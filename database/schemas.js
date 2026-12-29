/**
 * database/schemas.js
 * -------------------
 * Shared enums and MongoDB $jsonSchema validators kept compatible with the
 * existing Python/Flask CivicLens collections while supporting citizen
 * verification, email verification, news, and public transparency reports.
 */

export const ALLOWED_CATEGORIES = [
  'Road Potholes',
  'Garbage Problem',
  'Water Leakage',
  'Broken Streetlight',
  'Drainage Problem',
  'Damaged Public Infrastructure',
  'Other',
];

export const ALLOWED_STATUSES = [
  'pending',
  'under_review',
  'in_progress',
  'awaiting_verification',
  'resolved',
  'reopened',
  'rejected',
];

export const ALLOWED_PRIORITIES = ['low', 'medium', 'high', 'critical'];

export const ALLOWED_ROLES = ['citizen', 'admin'];

export const DEFAULT_DEPARTMENTS = [
  {
    name: 'Roads & Highways',
    code: 'ROADS',
    description: 'Potholes, broken pavements, road cracks, and traffic signage.',
    categories: ['Road Potholes'],
    email: 'roads@civiclens.local',
  },
  {
    name: 'Sanitation & Waste Management',
    code: 'SANITATION',
    description: 'Garbage overflow, missed pickups, illegal dumping, and street sweeping.',
    categories: ['Garbage Problem'],
    email: 'sanitation@civiclens.local',
  },
  {
    name: 'Water Supply Board',
    code: 'WATER',
    description: 'Burst pipes, water leakage, low pressure, and supply disruptions.',
    categories: ['Water Leakage'],
    email: 'water@civiclens.local',
  },
  {
    name: 'Electrical & Street Lighting',
    code: 'LIGHTING',
    description: 'Non-functional streetlights, exposed wiring, and dark public zones.',
    categories: ['Broken Streetlight'],
    email: 'lighting@civiclens.local',
  },
  {
    name: 'Drainage & Sewerage',
    code: 'DRAINAGE',
    description: 'Blocked drains, waterlogging, open manholes, and sewage overflow.',
    categories: ['Drainage Problem'],
    email: 'drainage@civiclens.local',
  },
  {
    name: 'Public Works & Infrastructure',
    code: 'INFRA',
    description: 'Damaged benches, bus stops, footbridges, railings, and civic buildings.',
    categories: ['Damaged Public Infrastructure'],
    email: 'infra@civiclens.local',
  },
  {
    name: 'General Civic Cell',
    code: 'GENERAL',
    description: 'Miscellaneous civic issues requiring triage and routing.',
    categories: ['Other'],
    email: 'general@civiclens.local',
  },
];

export const COLLECTION_VALIDATORS = {
  users: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['full_name', 'email', 'password_hash', 'role', 'created_at'],
      properties: {
        full_name: { bsonType: 'string', minLength: 2, maxLength: 120 },
        email: { bsonType: 'string', minLength: 5, maxLength: 254 },
        password_hash: { bsonType: 'string' },
        role: { enum: ALLOWED_ROLES },
        is_active: { bsonType: 'bool' },
        email_verified: { bsonType: 'bool' },
      },
    },
  },
  complaints: {
    $jsonSchema: {
      bsonType: 'object',
      required: [
        'complaint_id',
        'user_id',
        'title',
        'description',
        'category',
        'status',
        'priority',
        'latitude',
        'longitude',
        'created_at',
      ],
      properties: {
        complaint_id: { bsonType: 'string' },
        title: { bsonType: 'string', minLength: 3, maxLength: 150 },
        description: { bsonType: 'string', minLength: 10, maxLength: 3000 },
        category: { enum: ALLOWED_CATEGORIES },
        status: { enum: ALLOWED_STATUSES },
        priority: { enum: ALLOWED_PRIORITIES },
        latitude: { bsonType: ['double', 'int'] },
        longitude: { bsonType: ['double', 'int'] },
        citizen_verified: { bsonType: 'bool' },
      },
    },
  },
  departments: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['name', 'code', 'categories'],
      properties: {
        name: { bsonType: 'string' },
        code: { bsonType: 'string' },
        categories: { bsonType: 'array' },
      },
    },
  },
  complaint_updates: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['complaint_object_id', 'message', 'updated_by_role', 'created_at'],
    },
  },
  password_resets: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['user_id', 'token_hash', 'expires_at', 'used', 'created_at'],
      properties: {
        token_hash: { bsonType: 'string' },
        used: { bsonType: 'bool' },
      },
    },
  },
  email_verifications: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['user_id', 'token_hash', 'expires_at', 'used', 'created_at'],
      properties: {
        token_hash: { bsonType: 'string' },
        used: { bsonType: 'bool' },
      },
    },
  },
  notifications: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['user_id', 'title', 'message', 'is_read', 'created_at'],
      properties: {
        is_read: { bsonType: 'bool' },
      },
    },
  },
  news_articles: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['title', 'summary', 'category', 'published', 'created_at'],
      properties: {
        title: { bsonType: 'string', minLength: 3, maxLength: 180 },
        summary: { bsonType: 'string', minLength: 5, maxLength: 600 },
        published: { bsonType: 'bool' },
      },
    },
  },
  public_reports: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['title', 'period', 'summary', 'published', 'created_at'],
      properties: {
        title: { bsonType: 'string', minLength: 3, maxLength: 180 },
        period: { bsonType: 'string', minLength: 2, maxLength: 60 },
        published: { bsonType: 'bool' },
      },
    },
  },
};
