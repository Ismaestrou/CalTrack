from app.calc import portion_nutrition, rescale_entry


def test_portion_nutrition_scales_per_100g_values():
    values = portion_nutrition(kcal_100g=380, protein_100g=10, carbs_100g=65, fat_100g=7, portion_grams=40)
    assert values == {"calories_kcal": 152.0, "protein_g": 4.0, "carbs_g": 26.0, "fat_g": 2.8}


def test_rescale_entry_keeps_ratio():
    entry = {"portion_grams": 150, "calories_kcal": 145.5, "protein_g": 8.1, "carbs_g": 6.0, "fat_g": 9.0}
    values = rescale_entry(entry, 300)
    assert values == {"calories_kcal": 291.0, "protein_g": 16.2, "carbs_g": 12.0, "fat_g": 18.0}
