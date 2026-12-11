"""Deterministic calorie and macro calculation (source of truth for diary totals)."""


def scale_per_100g(per_100g: float, grams: float) -> float:
    """Scales a per-100 g nutrition value to the consumed portion in grams."""
    return per_100g * grams / 100.0


def portion_nutrition(kcal_100g: float, protein_100g: float, carbs_100g: float,
                      fat_100g: float, portion_grams: float) -> dict:
    return {
        "calories_kcal": round(scale_per_100g(kcal_100g, portion_grams), 1),
        "protein_g": round(scale_per_100g(protein_100g, portion_grams), 2),
        "carbs_g": round(scale_per_100g(carbs_100g, portion_grams), 2),
        "fat_g": round(scale_per_100g(fat_100g, portion_grams), 2),
    }


def rescale_entry(entry: dict, new_portion_grams: float) -> dict:
    """Recalculates stored nutrition values when the portion changes."""
    factor = new_portion_grams / float(entry["portion_grams"])
    return {
        "calories_kcal": round(float(entry["calories_kcal"]) * factor, 1),
        "protein_g": round(float(entry["protein_g"]) * factor, 2),
        "carbs_g": round(float(entry["carbs_g"]) * factor, 2),
        "fat_g": round(float(entry["fat_g"]) * factor, 2),
    }
