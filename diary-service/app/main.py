"""CalTrack Nutrition & Diary Service (Python + FastAPI).

Owns daily goals, food diary entries and custom foods; computes portions and daily totals.
It is called only by the API Gateway, which authenticates the user (JWT) and forwards
the user id in the X-User-Id header.
"""

import os
import uuid
from contextlib import asynccontextmanager
from datetime import date as date_type
from datetime import datetime
from typing import Annotated, Optional
from zoneinfo import ZoneInfo

from fastapi import Depends, FastAPI, Header, HTTPException, Query, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

from . import calc
from .db import create_pool, migrate
from .schemas import (
    CustomFood,
    CustomFoodIn,
    Dashboard,
    DashboardQuery,
    FoodLogCreate,
    FoodLogEntry,
    FoodLogUpdate,
    Goal,
    GoalIn,
    validate_tz,
)

DATABASE_URL = os.getenv("DATABASE_URL", "postgresql://caltrack:caltrack@localhost:5432/caltrack")
INTERNAL_TOKEN = os.getenv("INTERNAL_TOKEN")

ENTRY_COLUMNS = """id, product_id, food_name, portion_grams, meal_type,
  calories_kcal, protein_g, carbs_g, fat_g, logged_at"""
GOAL_COLUMNS = "id, target_calories, target_protein_g, target_carbs_g, target_fat_g, created_at"
CUSTOM_COLUMNS = "id, food_name, kcal_100g, protein_100g, carbs_100g, fat_100g, created_at, updated_at"


class ApiError(HTTPException):
    def __init__(self, status_code: int, code: str, message: str):
        super().__init__(status_code=status_code, detail={"code": code, "message": message})


@asynccontextmanager
async def lifespan(app: FastAPI):
    pool = create_pool(DATABASE_URL)
    migrate(pool)
    app.state.pool = pool
    yield
    pool.close()


app = FastAPI(
    title="CalTrack Nutrition & Diary Service",
    version="0.1.0",
    description="Food diary CRUD, portion calculations, calorie and macro totals, daily goals and history.",
    lifespan=lifespan,
)


# ---------- consistent error object ----------

@app.exception_handler(StarletteHTTPException)
async def http_error(_request: Request, exc: StarletteHTTPException):
    if isinstance(exc.detail, dict) and "code" in exc.detail:
        body = exc.detail
    else:
        body = {"code": "NOT_FOUND" if exc.status_code == 404 else "HTTP_ERROR", "message": str(exc.detail)}
    return JSONResponse(status_code=exc.status_code, content={"error": body})


@app.exception_handler(RequestValidationError)
async def validation_error(_request: Request, exc: RequestValidationError):
    details = [
        {"field": ".".join(str(p) for p in err["loc"] if p != "body"), "message": err["msg"]}
        for err in exc.errors()
    ]
    message = "; ".join(f"{d['field']}: {d['message']}" if d["field"] else d["message"] for d in details)
    return JSONResponse(
        status_code=422,
        content={"error": {"code": "VALIDATION_ERROR", "message": message, "details": details}},
    )


# ---------- dependencies ----------

def internal_auth(x_internal_token: Annotated[Optional[str], Header()] = None) -> None:
    if INTERNAL_TOKEN and x_internal_token != INTERNAL_TOKEN:
        raise ApiError(401, "UNAUTHORIZED", "Missing or invalid internal token.")


def current_user(x_user_id: Annotated[Optional[str], Header()] = None) -> str:
    try:
        return str(uuid.UUID(x_user_id or ""))
    except ValueError:
        raise ApiError(401, "UNAUTHORIZED", "Missing authenticated user.")


def get_pool(request: Request):
    return request.app.state.pool


UserId = Annotated[str, Depends(current_user)]
Auth = [Depends(internal_auth)]


def local_today(tz: str) -> date_type:
    return datetime.now(ZoneInfo(tz)).date()


def tz_param(tz: str = Query("UTC", description="IANA time zone used to define the calendar day")) -> str:
    try:
        return validate_tz(tz)
    except ValueError as exc:
        raise ApiError(422, "VALIDATION_ERROR", str(exc))


@app.get("/health", tags=["health"])
def health():
    return {"status": "ok", "service": "diary"}


# ---------- food diary CRUD ----------

@app.get("/food-logs", response_model=list[FoodLogEntry], dependencies=Auth, tags=["food-logs"])
def list_food_logs(
    user_id: UserId,
    tz: Annotated[str, Depends(tz_param)],
    date: Optional[date_type] = Query(None, description="Local calendar day (YYYY-MM-DD)"),
    from_date: Optional[date_type] = Query(None, alias="from"),
    to_date: Optional[date_type] = Query(None, alias="to"),
    limit: int = Query(200, ge=1, le=1000),
    pool=Depends(get_pool),
):
    if date is not None:
        from_date = to_date = date
    clauses = ["user_id = %(user)s"]
    params = {"user": user_id, "tz": tz, "limit": limit}
    if from_date is not None:
        clauses.append("(logged_at AT TIME ZONE %(tz)s)::date >= %(from)s")
        params["from"] = from_date
    if to_date is not None:
        clauses.append("(logged_at AT TIME ZONE %(tz)s)::date <= %(to)s")
        params["to"] = to_date
    order = "ASC" if date is not None else "DESC"
    sql = f"""SELECT {ENTRY_COLUMNS} FROM diary.food_log_entries
              WHERE {' AND '.join(clauses)} ORDER BY logged_at {order}, id {order} LIMIT %(limit)s"""
    with pool.connection() as conn:
        return conn.execute(sql, params).fetchall()


@app.post("/food-logs", response_model=FoodLogEntry, status_code=201, dependencies=Auth, tags=["food-logs"])
def create_food_log(body: FoodLogCreate, user_id: UserId, pool=Depends(get_pool)):
    values = calc.portion_nutrition(
        body.kcal_100g, body.protein_100g, body.carbs_100g, body.fat_100g, body.portion_grams
    )
    with pool.connection() as conn:
        return conn.execute(
            f"""INSERT INTO diary.food_log_entries
                  (user_id, product_id, food_name, portion_grams, meal_type,
                   calories_kcal, protein_g, carbs_g, fat_g, logged_at)
                VALUES (%(user)s, %(product_id)s, %(food_name)s, %(portion)s, %(meal)s,
                        %(calories_kcal)s, %(protein_g)s, %(carbs_g)s, %(fat_g)s, COALESCE(%(logged_at)s, now()))
                RETURNING {ENTRY_COLUMNS}""",
            {
                "user": user_id,
                "product_id": body.product_id,
                "food_name": body.food_name,
                "portion": round(body.portion_grams, 1),
                "meal": body.meal_type,
                "logged_at": body.logged_at,
                **values,
            },
        ).fetchone()


def _get_owned_entry(conn, entry_id: int, user_id: str) -> dict:
    row = conn.execute(
        f"SELECT {ENTRY_COLUMNS} FROM diary.food_log_entries WHERE id = %s AND user_id = %s",
        (entry_id, user_id),
    ).fetchone()
    if row is None:
        # Same answer for "does not exist" and "belongs to someone else".
        raise ApiError(404, "FOOD_LOG_NOT_FOUND", "Food diary entry not found.")
    return row


@app.get("/food-logs/{entry_id}", response_model=FoodLogEntry, dependencies=Auth, tags=["food-logs"])
def get_food_log(entry_id: int, user_id: UserId, pool=Depends(get_pool)):
    with pool.connection() as conn:
        return _get_owned_entry(conn, entry_id, user_id)


@app.patch("/food-logs/{entry_id}", response_model=FoodLogEntry, dependencies=Auth, tags=["food-logs"])
def update_food_log(entry_id: int, body: FoodLogUpdate, user_id: UserId, pool=Depends(get_pool)):
    with pool.connection() as conn:
        entry = _get_owned_entry(conn, entry_id, user_id)
        changes: dict = {}
        if body.portion_grams is not None:
            changes["portion_grams"] = round(body.portion_grams, 1)
            changes.update(calc.rescale_entry(entry, body.portion_grams))
        if body.logged_at is not None:
            changes["logged_at"] = body.logged_at
        if body.meal_type is not None:
            changes["meal_type"] = body.meal_type
        if body.food_name is not None:
            changes["food_name"] = body.food_name.strip()
        if not changes:
            return entry
        assignments = ", ".join(f"{col} = %({col})s" for col in changes)
        return conn.execute(
            f"""UPDATE diary.food_log_entries SET {assignments}
                WHERE id = %(id)s AND user_id = %(user)s RETURNING {ENTRY_COLUMNS}""",
            {**changes, "id": entry_id, "user": user_id},
        ).fetchone()


@app.delete("/food-logs/{entry_id}", status_code=204, dependencies=Auth, tags=["food-logs"])
def delete_food_log(entry_id: int, user_id: UserId, pool=Depends(get_pool)):
    with pool.connection() as conn:
        _get_owned_entry(conn, entry_id, user_id)
        conn.execute("DELETE FROM diary.food_log_entries WHERE id = %s AND user_id = %s", (entry_id, user_id))
    return Response(status_code=204)


# ---------- daily goals ----------

def _current_goal(conn, user_id: str) -> Optional[dict]:
    return conn.execute(
        f"SELECT {GOAL_COLUMNS} FROM diary.daily_goals WHERE user_id = %s ORDER BY created_at DESC, id DESC LIMIT 1",
        (user_id,),
    ).fetchone()


@app.get("/goals", response_model=Goal, dependencies=Auth, tags=["goals"])
def get_goal(user_id: UserId, pool=Depends(get_pool)):
    with pool.connection() as conn:
        goal = _current_goal(conn, user_id)
    if goal is None:
        raise ApiError(404, "GOAL_NOT_SET", "No daily goal has been set yet.")
    return goal


@app.post("/goals", response_model=Goal, status_code=201, dependencies=Auth, tags=["goals"])
def set_goal(body: GoalIn, user_id: UserId, pool=Depends(get_pool)):
    """Creates or updates the daily targets. Each change is stored, the latest one is the active goal."""
    with pool.connection() as conn:
        return conn.execute(
            f"""INSERT INTO diary.daily_goals (user_id, target_calories, target_protein_g, target_carbs_g, target_fat_g)
                VALUES (%s, %s, %s, %s, %s) RETURNING {GOAL_COLUMNS}""",
            (user_id, body.target_calories, body.target_protein_g, body.target_carbs_g, body.target_fat_g),
        ).fetchone()


# ---------- custom foods (manual entry fallback) ----------

@app.get("/custom-foods", response_model=list[CustomFood], dependencies=Auth, tags=["custom-foods"])
def list_custom_foods(user_id: UserId, q: Optional[str] = Query(None, max_length=100), pool=Depends(get_pool)):
    sql = f"SELECT {CUSTOM_COLUMNS} FROM diary.custom_foods WHERE user_id = %(user)s"
    params: dict = {"user": user_id}
    if q:
        sql += " AND food_name ILIKE %(q)s"
        params["q"] = "%" + q.replace("%", r"\%").replace("_", r"\_") + "%"
    sql += " ORDER BY food_name"
    with pool.connection() as conn:
        return conn.execute(sql, params).fetchall()


@app.post("/custom-foods", response_model=CustomFood, status_code=201, dependencies=Auth, tags=["custom-foods"])
def create_custom_food(body: CustomFoodIn, user_id: UserId, pool=Depends(get_pool)):
    with pool.connection() as conn:
        return conn.execute(
            f"""INSERT INTO diary.custom_foods (user_id, food_name, kcal_100g, protein_100g, carbs_100g, fat_100g)
                VALUES (%s, %s, %s, %s, %s, %s) RETURNING {CUSTOM_COLUMNS}""",
            (user_id, body.food_name.strip(), body.kcal_100g, body.protein_100g, body.carbs_100g, body.fat_100g),
        ).fetchone()


@app.delete("/custom-foods/{food_id}", status_code=204, dependencies=Auth, tags=["custom-foods"])
def delete_custom_food(food_id: int, user_id: UserId, pool=Depends(get_pool)):
    with pool.connection() as conn:
        deleted = conn.execute(
            "DELETE FROM diary.custom_foods WHERE id = %s AND user_id = %s RETURNING id", (food_id, user_id)
        ).fetchone()
    if deleted is None:
        raise ApiError(404, "CUSTOM_FOOD_NOT_FOUND", "Custom food not found.")
    return Response(status_code=204)


# ---------- dashboard ----------

def build_dashboard(pool, user_id: str, day: Optional[date_type], tz: str) -> dict:
    day = day or local_today(tz)
    params = {"user": user_id, "tz": tz, "day": day}
    day_filter = "user_id = %(user)s AND (logged_at AT TIME ZONE %(tz)s)::date = %(day)s"
    with pool.connection() as conn:
        totals = conn.execute(
            f"""SELECT COALESCE(SUM(calories_kcal), 0) AS calories_kcal, COALESCE(SUM(protein_g), 0) AS protein_g,
                       COALESCE(SUM(carbs_g), 0) AS carbs_g, COALESCE(SUM(fat_g), 0) AS fat_g,
                       COUNT(*)::int AS entries
                FROM diary.food_log_entries WHERE {day_filter}""",
            params,
        ).fetchone()
        meals = conn.execute(
            f"""SELECT meal_type, SUM(calories_kcal) AS calories_kcal, SUM(protein_g) AS protein_g,
                       SUM(carbs_g) AS carbs_g, SUM(fat_g) AS fat_g
                FROM diary.food_log_entries WHERE {day_filter} GROUP BY meal_type""",
            params,
        ).fetchall()
        recent = conn.execute(
            f"""SELECT {ENTRY_COLUMNS} FROM diary.food_log_entries WHERE {day_filter}
                ORDER BY logged_at DESC, id DESC LIMIT 5""",
            params,
        ).fetchall()
        history = conn.execute(
            """SELECT d::date AS date, COALESCE(SUM(f.calories_kcal), 0) AS calories_kcal, COUNT(f.id)::int AS entries
               FROM generate_series(%(day)s::date - 6, %(day)s::date, interval '1 day') AS d
               LEFT JOIN diary.food_log_entries f
                 ON f.user_id = %(user)s AND (f.logged_at AT TIME ZONE %(tz)s)::date = d::date
               GROUP BY d ORDER BY d DESC""",
            params,
        ).fetchall()
        goal = _current_goal(conn, user_id)

    def r(v, n=1):
        return round(float(v), n)

    total_block = {k: r(totals[k], 1 if k == "calories_kcal" else 2)
                   for k in ("calories_kcal", "protein_g", "carbs_g", "fat_g")}
    by_meal = {m: {"calories_kcal": 0.0, "protein_g": 0.0, "carbs_g": 0.0, "fat_g": 0.0}
               for m in ("breakfast", "lunch", "dinner", "snack")}
    for row in meals:
        by_meal[row["meal_type"]] = {k: r(row[k], 1 if k == "calories_kcal" else 2)
                                     for k in ("calories_kcal", "protein_g", "carbs_g", "fat_g")}
    remaining = progress = None
    if goal is not None:
        remaining = r(goal["target_calories"] - total_block["calories_kcal"])
        progress = r(100 * total_block["calories_kcal"] / goal["target_calories"])
    return {
        "date": day,
        "tz": tz,
        "totals": total_block,
        "goal": goal,
        "remaining_kcal": remaining,
        "progress_pct": progress,
        "entries_count": totals["entries"],
        "by_meal": by_meal,
        "recent_entries": recent,
        "history": history,
    }


@app.get("/dashboard/today", response_model=Dashboard, dependencies=Auth, tags=["dashboard"])
def dashboard_today(
    user_id: UserId,
    tz: Annotated[str, Depends(tz_param)],
    date: Optional[date_type] = Query(None, description="Local calendar day; defaults to today in tz"),
    pool=Depends(get_pool),
):
    return build_dashboard(pool, user_id, date, tz)


@app.post("/dashboard/today", response_model=Dashboard, dependencies=Auth, tags=["dashboard"])
def dashboard_for(body: DashboardQuery, user_id: UserId, pool=Depends(get_pool)):
    return build_dashboard(pool, user_id, body.date, body.tz)


# ---------- data rights (export / deletion), called by the gateway ----------

def _path_user(user_id: str) -> str:
    try:
        return str(uuid.UUID(user_id))
    except ValueError:
        raise ApiError(422, "VALIDATION_ERROR", "Invalid user id.")


@app.get("/users/{user_id}/data", dependencies=Auth, tags=["data-rights"])
def export_user_data(user_id: str, pool=Depends(get_pool)):
    uid = _path_user(user_id)
    with pool.connection() as conn:
        return {
            "goals": conn.execute(
                f"SELECT {GOAL_COLUMNS} FROM diary.daily_goals WHERE user_id = %s ORDER BY created_at", (uid,)
            ).fetchall(),
            "food_logs": conn.execute(
                f"SELECT {ENTRY_COLUMNS} FROM diary.food_log_entries WHERE user_id = %s ORDER BY logged_at", (uid,)
            ).fetchall(),
            "custom_foods": conn.execute(
                f"SELECT {CUSTOM_COLUMNS} FROM diary.custom_foods WHERE user_id = %s ORDER BY id", (uid,)
            ).fetchall(),
        }


@app.delete("/users/{user_id}/data", status_code=204, dependencies=Auth, tags=["data-rights"])
def delete_user_data(user_id: str, pool=Depends(get_pool)):
    uid = _path_user(user_id)
    with pool.connection() as conn:
        with conn.transaction():
            conn.execute("DELETE FROM diary.food_log_entries WHERE user_id = %s", (uid,))
            conn.execute("DELETE FROM diary.daily_goals WHERE user_id = %s", (uid,))
            conn.execute("DELETE FROM diary.custom_foods WHERE user_id = %s", (uid,))
    return Response(status_code=204)
