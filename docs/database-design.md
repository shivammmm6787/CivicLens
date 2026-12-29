# CivicLens – MongoDB Database Design Primer

## Core MongoDB Concepts (For Beginners)
- **Database**: A container of related collections (ours is `civiclens`).
- **Collection**: Similar to a SQL table; holds related documents (`users`, `complaints`, etc.).
- **Document**: A single JSON-like record stored in BSON format (e.g., one user or one complaint).
- **ObjectId**: MongoDB's default unique 12-byte identifier (`_id`), automatically created for every document.
- **Index**: A fast lookup structure (like a book's index) that speeds up searches, sorting, and enforces uniqueness (e.g., unique `email` and unique `complaint_id`).
- **TTL Index**: A special index that **automatically deletes expired documents** (used on `password_resets` and `sessions`).
- **Document References**: Linking collections together by storing another document's `ObjectId` (e.g., `complaints.user_id` references `users._id`, and `complaints.assigned_department_id` references `departments._id`).
- **CRUD Operations**: **C**reate (`insert_one`), **R**ead (`find`, `find_one`), **U**pdate (`update_one`, `update_many`), **D**elete (`delete_one`, `delete_many`).

## Collections Overview

| Collection | Purpose | Key Indexes |
| :--- | :--- | :--- |
| `users` | Citizen & admin accounts (`password_hash`, never plaintext!) | Unique `email`; `(role, created_at)` |
| `complaints` | Reported civic issues with GPS, category, status, priority, image filename | Unique `complaint_id`; `(user_id, created_at)`; `(status, priority)`; `(latitude, longitude)`; text search |
| `departments` | Municipal departments seeded automatically | Unique `code`, unique `name` |
| `complaint_updates` | Immutable status/assignment timeline per complaint | `(complaint_object_id, created_at)` |
| `password_resets` | SHA-256 hashed, single-use, 30-min reset tokens | Unique `token_hash`; TTL on `expires_at` |
| `notifications` | User alerts for submissions, assignments, status changes | `(user_id, is_read, created_at)` |
| `sessions` | Server-side Flask sessions (`_id` is SHA-256 hash of cookie `sid`) | TTL on `expires_at`; `user_id` |

## Collection Validators (`$jsonSchema`)
Applied automatically by `database/indexes.py` to enforce required fields, enum values (`role`, `category`, `status`, `priority`), and types at the database layer.
