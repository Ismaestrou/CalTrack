// OpenAPI 3.1 contract for the public gateway routes (served at /api/v1/openapi.json, docs at /api/docs).

const ref = (name) => ({ $ref: `#/components/schemas/${name}` });
const json = (schema, example) => ({ 'application/json': { schema, ...(example ? { example } : {}) } });
const errorResponse = (description) => ({ description, content: json(ref('Error')) });
const authErrors = { 401: errorResponse('Missing, invalid or expired token') };
const secured = [{ bearerAuth: [] }];
const idParam = { name: 'id', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } };
const tzParam = {
  name: 'tz', in: 'query', schema: { type: 'string', default: 'UTC', example: 'Europe/Madrid' },
  description: 'IANA time zone that defines the calendar day',
};
const dateParam = { name: 'date', in: 'query', schema: { type: 'string', format: 'date' }, description: 'Local day (YYYY-MM-DD)' };

export const openapi = {
  openapi: '3.1.0',
  info: {
    title: 'CalTrack API',
    version: '0.1.0',
    description:
      'Public REST API of the CalTrack API Gateway. JSON in / JSON out. Every error uses the same object: ' +
      '`{ "error": { "code", "message", "details?" } }`. Nutrition values are estimates, not medical advice. ' +
      'Product data from Open Food Facts (ODbL).',
  },
  servers: [{ url: '/api/v1' }],
  tags: [
    { name: 'auth' }, { name: 'products' }, { name: 'food-logs' }, { name: 'goals' },
    { name: 'custom-foods' }, { name: 'dashboard' }, { name: 'account' },
  ],
  paths: {
    '/auth/register': {
      post: {
        tags: ['auth'], summary: 'Create account',
        requestBody: { required: true, content: json(ref('Credentials'), { email: 'ana@example.com', password: 'a-long-password' }) },
        responses: {
          201: { description: 'Account created', content: json(ref('Token')) },
          409: errorResponse('Email already registered'),
          422: errorResponse('Invalid email or password'),
        },
      },
    },
    '/auth/login': {
      post: {
        tags: ['auth'], summary: 'Return access token',
        requestBody: { required: true, content: json(ref('Credentials')) },
        responses: { 200: { description: 'Logged in', content: json(ref('Token')) }, 401: errorResponse('Wrong credentials') },
      },
    },
    '/products/barcode/{code}': {
      get: {
        tags: ['products'], summary: 'Look up product by barcode', security: secured,
        parameters: [{ name: 'code', in: 'path', required: true, schema: { type: 'string', example: '3017624010701' }, description: 'EAN-8, UPC-A, EAN-13 or GTIN-14' }],
        responses: {
          200: { description: 'Product (values per 100 g)', content: json(ref('Product')) },
          400: errorResponse('Invalid barcode format'),
          404: errorResponse('Product not found: enter the food manually'),
          503: errorResponse('Product provider unavailable: enter the food manually'),
          ...authErrors,
        },
      },
    },
    '/food-logs': {
      get: {
        tags: ['food-logs'], summary: 'List food diary entries', security: secured,
        parameters: [
          dateParam, tzParam,
          { name: 'from', in: 'query', schema: { type: 'string', format: 'date' } },
          { name: 'to', in: 'query', schema: { type: 'string', format: 'date' } },
          { name: 'limit', in: 'query', schema: { type: 'integer', default: 200, maximum: 1000 } },
        ],
        responses: { 200: { description: 'Entries', content: json({ type: 'array', items: ref('FoodLogEntry') }) }, ...authErrors },
      },
      post: {
        tags: ['food-logs'], summary: 'Create food diary entry', security: secured,
        description: 'Calories and macros are calculated by the diary service from the per-100 g values and the portion. ' +
          'With product_id, values not sent are taken from the cached product.',
        requestBody: {
          required: true,
          content: json(ref('FoodLogCreate'), { product_id: 1, portion_grams: 40, meal_type: 'breakfast' }),
        },
        responses: {
          201: { description: 'Created', content: json(ref('FoodLogEntry')) },
          422: errorResponse('Validation error'), ...authErrors,
        },
      },
    },
    '/food-logs/{id}': {
      get: {
        tags: ['food-logs'], summary: 'Get one entry', security: secured, parameters: [idParam],
        responses: { 200: { description: 'Entry', content: json(ref('FoodLogEntry')) }, 404: errorResponse('Not found'), ...authErrors },
      },
      patch: {
        tags: ['food-logs'], summary: 'Update portion or timestamp', security: secured, parameters: [idParam],
        requestBody: { required: true, content: json(ref('FoodLogUpdate'), { portion_grams: 200 }) },
        responses: {
          200: { description: 'Updated (nutrition recalculated)', content: json(ref('FoodLogEntry')) },
          404: errorResponse('Not found'), 422: errorResponse('Validation error'), ...authErrors,
        },
      },
      delete: {
        tags: ['food-logs'], summary: 'Delete entry', security: secured, parameters: [idParam],
        responses: { 204: { description: 'Deleted' }, 404: errorResponse('Not found'), ...authErrors },
      },
    },
    '/goals': {
      get: {
        tags: ['goals'], summary: 'Current daily targets', security: secured,
        responses: { 200: { description: 'Goal', content: json(ref('Goal')) }, 404: errorResponse('No goal set yet'), ...authErrors },
      },
      post: {
        tags: ['goals'], summary: 'Create or update daily targets', security: secured,
        requestBody: { required: true, content: json(ref('GoalIn'), { target_calories: 2000, target_protein_g: 100, target_carbs_g: 250, target_fat_g: 65 }) },
        responses: { 201: { description: 'Saved', content: json(ref('Goal')) }, 422: errorResponse('Validation error'), ...authErrors },
      },
    },
    '/custom-foods': {
      get: {
        tags: ['custom-foods'], summary: 'List custom foods (manual entries)', security: secured,
        parameters: [{ name: 'q', in: 'query', schema: { type: 'string' }, description: 'Filter by name' }],
        responses: { 200: { description: 'Custom foods', content: json({ type: 'array', items: ref('CustomFood') }) }, ...authErrors },
      },
      post: {
        tags: ['custom-foods'], summary: 'Create custom food', security: secured,
        requestBody: { required: true, content: json(ref('CustomFoodIn')) },
        responses: { 201: { description: 'Created', content: json(ref('CustomFood')) }, 422: errorResponse('Validation error'), ...authErrors },
      },
    },
    '/custom-foods/{id}': {
      delete: {
        tags: ['custom-foods'], summary: 'Delete custom food', security: secured, parameters: [idParam],
        responses: { 204: { description: 'Deleted' }, 404: errorResponse('Not found'), ...authErrors },
      },
    },
    '/dashboard/today': {
      get: {
        tags: ['dashboard'], summary: 'Get calorie and macro totals', security: secured, parameters: [dateParam, tzParam],
        responses: { 200: { description: 'Daily dashboard', content: json(ref('Dashboard')) }, ...authErrors },
      },
      post: {
        tags: ['dashboard'], summary: 'Get calorie and macro totals for a given day', security: secured,
        requestBody: { content: json({ type: 'object', properties: { date: { type: 'string', format: 'date' }, tz: { type: 'string' } } }) },
        responses: { 200: { description: 'Daily dashboard', content: json(ref('Dashboard')) }, ...authErrors },
      },
    },
    '/account/export': {
      get: {
        tags: ['account'], summary: 'Export all personal data (JSON)', security: secured,
        responses: { 200: { description: 'Export file' }, ...authErrors },
      },
    },
    '/account': {
      delete: {
        tags: ['account'], summary: 'Delete account and all data', security: secured,
        requestBody: { required: true, content: json({ type: 'object', required: ['password'], properties: { password: { type: 'string' } } }) },
        responses: { 204: { description: 'Deleted' }, ...authErrors },
      },
    },
  },
  components: {
    securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } },
    schemas: {
      Error: {
        type: 'object', required: ['error'],
        properties: {
          error: {
            type: 'object', required: ['code', 'message'],
            properties: {
              code: { type: 'string', example: 'VALIDATION_ERROR' },
              message: { type: 'string' },
              details: {},
            },
          },
        },
      },
      Credentials: {
        type: 'object', required: ['email', 'password'],
        properties: { email: { type: 'string', format: 'email' }, password: { type: 'string', minLength: 8, maxLength: 128 } },
      },
      Token: {
        type: 'object',
        properties: {
          access_token: { type: 'string' }, token_type: { type: 'string', example: 'Bearer' },
          expires_in: { type: 'integer', example: 3600 },
          user: { type: 'object', properties: { id: { type: 'string', format: 'uuid' }, email: { type: 'string' } } },
        },
      },
      Product: {
        type: 'object',
        properties: {
          id: { type: 'integer' }, barcode: { type: 'string' }, product_name: { type: 'string' },
          brand: { type: ['string', 'null'] }, serving_size: { type: ['string', 'null'], example: '15 g' },
          serving_quantity_g: { type: ['number', 'null'] },
          kcal_100g: { type: ['number', 'null'] }, protein_100g: { type: ['number', 'null'] },
          carbs_100g: { type: ['number', 'null'] }, fat_100g: { type: ['number', 'null'] },
          source: { type: 'string', example: 'openfoodfacts' }, fetched_at: { type: 'string', format: 'date-time' },
          lookup_status: { type: 'string', enum: ['found', 'cached'] },
          missing_fields: { type: 'array', items: { type: 'string' } },
          basis: { type: 'string', const: 'per_100g' },
        },
      },
      MealType: { type: 'string', enum: ['breakfast', 'lunch', 'dinner', 'snack'] },
      FoodLogCreate: {
        type: 'object', required: ['portion_grams', 'meal_type'],
        properties: {
          product_id: { type: ['integer', 'null'] },
          food_name: { type: 'string', maxLength: 200, description: 'Required without product_id' },
          portion_grams: { type: 'number', exclusiveMinimum: 0, maximum: 5000 },
          meal_type: ref('MealType'),
          kcal_100g: { type: 'number', minimum: 0, maximum: 900, description: 'Required without product_id' },
          protein_100g: { type: 'number', minimum: 0, maximum: 100 },
          carbs_100g: { type: 'number', minimum: 0, maximum: 100 },
          fat_100g: { type: 'number', minimum: 0, maximum: 100 },
          logged_at: { type: 'string', format: 'date-time' },
        },
      },
      FoodLogUpdate: {
        type: 'object', minProperties: 1,
        properties: {
          portion_grams: { type: 'number', exclusiveMinimum: 0, maximum: 5000 },
          logged_at: { type: 'string', format: 'date-time' },
          meal_type: ref('MealType'),
          food_name: { type: 'string', maxLength: 200 },
        },
      },
      FoodLogEntry: {
        type: 'object',
        properties: {
          id: { type: 'integer' }, product_id: { type: ['integer', 'null'] }, food_name: { type: 'string' },
          portion_grams: { type: 'number' }, meal_type: ref('MealType'),
          calories_kcal: { type: 'number' }, protein_g: { type: 'number' }, carbs_g: { type: 'number' }, fat_g: { type: 'number' },
          logged_at: { type: 'string', format: 'date-time' },
        },
      },
      GoalIn: {
        type: 'object', required: ['target_calories'],
        properties: {
          target_calories: { type: 'integer', minimum: 500, maximum: 10000 },
          target_protein_g: { type: ['number', 'null'] }, target_carbs_g: { type: ['number', 'null'] }, target_fat_g: { type: ['number', 'null'] },
        },
      },
      Goal: {
        allOf: [ref('GoalIn'), { type: 'object', properties: { id: { type: 'integer' }, created_at: { type: 'string', format: 'date-time' } } }],
      },
      CustomFoodIn: {
        type: 'object', required: ['food_name', 'kcal_100g'],
        properties: {
          food_name: { type: 'string' }, kcal_100g: { type: 'number' },
          protein_100g: { type: 'number' }, carbs_100g: { type: 'number' }, fat_100g: { type: 'number' },
        },
      },
      CustomFood: {
        allOf: [ref('CustomFoodIn'), { type: 'object', properties: { id: { type: 'integer' }, created_at: { type: 'string' }, updated_at: { type: 'string' } } }],
      },
      Totals: {
        type: 'object',
        properties: { calories_kcal: { type: 'number' }, protein_g: { type: 'number' }, carbs_g: { type: 'number' }, fat_g: { type: 'number' } },
      },
      Dashboard: {
        type: 'object',
        properties: {
          date: { type: 'string', format: 'date' }, tz: { type: 'string' },
          totals: ref('Totals'), goal: { oneOf: [ref('Goal'), { type: 'null' }] },
          remaining_kcal: { type: ['number', 'null'] }, progress_pct: { type: ['number', 'null'] },
          entries_count: { type: 'integer' }, scans_today: { type: ['integer', 'null'] },
          by_meal: { type: 'object', additionalProperties: ref('Totals') },
          recent_entries: { type: 'array', items: ref('FoodLogEntry') },
          history: {
            type: 'array',
            items: { type: 'object', properties: { date: { type: 'string', format: 'date' }, calories_kcal: { type: 'number' }, entries: { type: 'integer' } } },
          },
        },
      },
    },
  },
};
