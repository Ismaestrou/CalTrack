"""Request/response models with input validation (portion sizes, nutrition values, dates)."""

from datetime import date as Date, datetime, timezone
from typing import Literal, Optional
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

MealType = Literal["breakfast", "lunch", "dinner", "snack"]


def validate_tz(value: str) -> str:
    try:
        ZoneInfo(value)
    except (ZoneInfoNotFoundError, ValueError) as exc:
        raise ValueError("tz must be an IANA time zone such as Europe/Madrid") from exc
    return value


def _aware(value: Optional[datetime]) -> Optional[datetime]:
    if value is not None and value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value


class Per100g(BaseModel):
    """Nutrition values per 100 g (energy in kcal, macros in grams)."""

    kcal_100g: float = Field(ge=0, le=900)
    protein_100g: float = Field(default=0, ge=0, le=100)
    carbs_100g: float = Field(default=0, ge=0, le=100)
    fat_100g: float = Field(default=0, ge=0, le=100)

    @model_validator(mode="after")
    def macros_fit_in_100g(self):
        if self.protein_100g + self.carbs_100g + self.fat_100g > 105:
            raise ValueError("protein + carbs + fat cannot exceed 100 g per 100 g")
        return self


class FoodLogCreate(Per100g):
    model_config = ConfigDict(extra="forbid")

    product_id: Optional[int] = Field(default=None, ge=1)
    food_name: str = Field(min_length=1, max_length=200)
    portion_grams: float = Field(gt=0, le=5000)
    meal_type: MealType
    logged_at: Optional[datetime] = None

    @field_validator("logged_at")
    @classmethod
    def aware_logged_at(cls, v):
        return _aware(v)

    @field_validator("food_name")
    @classmethod
    def strip_name(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("food_name cannot be empty")
        return v


class FoodLogUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    portion_grams: Optional[float] = Field(default=None, gt=0, le=5000)
    logged_at: Optional[datetime] = None
    meal_type: Optional[MealType] = None
    food_name: Optional[str] = Field(default=None, min_length=1, max_length=200)

    @field_validator("logged_at")
    @classmethod
    def aware_logged_at(cls, v):
        return _aware(v)

    @model_validator(mode="after")
    def at_least_one(self):
        if not self.model_fields_set:
            raise ValueError("provide at least one field to update")
        return self


class FoodLogEntry(BaseModel):
    id: int
    product_id: Optional[int]
    food_name: str
    portion_grams: float
    meal_type: MealType
    calories_kcal: float
    protein_g: float
    carbs_g: float
    fat_g: float
    logged_at: datetime


class GoalIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    target_calories: int = Field(ge=500, le=10000)
    target_protein_g: Optional[float] = Field(default=None, ge=0, le=1000)
    target_carbs_g: Optional[float] = Field(default=None, ge=0, le=2000)
    target_fat_g: Optional[float] = Field(default=None, ge=0, le=1000)


class Goal(GoalIn):
    model_config = ConfigDict(extra="ignore")

    id: int
    created_at: datetime


class CustomFoodIn(Per100g):
    model_config = ConfigDict(extra="forbid")

    food_name: str = Field(min_length=1, max_length=200)


class CustomFood(CustomFoodIn):
    model_config = ConfigDict(extra="ignore")

    id: int
    created_at: datetime
    updated_at: datetime


class Totals(BaseModel):
    calories_kcal: float
    protein_g: float
    carbs_g: float
    fat_g: float


class DayTotal(BaseModel):
    date: Date
    calories_kcal: float
    entries: int


class Dashboard(BaseModel):
    date: Date
    tz: str
    totals: Totals
    goal: Optional[Goal]
    remaining_kcal: Optional[float]
    progress_pct: Optional[float]
    entries_count: int
    by_meal: dict[str, Totals]
    recent_entries: list[FoodLogEntry]
    history: list[DayTotal]


class DashboardQuery(BaseModel):
    date: Optional[Date] = None
    tz: str = "UTC"

    @field_validator("tz")
    @classmethod
    def check_tz(cls, v: str) -> str:
        return validate_tz(v)
