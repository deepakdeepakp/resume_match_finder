import os
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

try:
    from pymongo import MongoClient, DESCENDING
except ImportError:
    MongoClient = None
    DESCENDING = -1

try:
    import bcrypt
except ImportError:
    bcrypt = None


def load_local_env() -> None:
    env_path = Path(__file__).with_name(".env")
    if not env_path.exists():
        return

    for line in env_path.read_text(encoding="utf-8-sig").splitlines():
        clean_line = line.strip()
        if not clean_line or clean_line.startswith("#") or "=" not in clean_line:
            continue

        key, value = clean_line.split("=", 1)
        os.environ.setdefault(key.strip(), value.strip().strip('"').strip("'"))


load_local_env()

MONGODB_URI = os.getenv("MONGODB_URI")
MONGODB_DB_NAME = os.getenv("MONGODB_DB_NAME", "resume_match_finder")
ANALYSIS_COLLECTION = "analysis_history"
USERS_COLLECTION = "users"

_client = None


def get_database():
    global _client

    if not MONGODB_URI or MongoClient is None:
        return None

    if _client is None:
        try:
            _client = MongoClient(MONGODB_URI, serverSelectionTimeoutMS=5000)
        except Exception:
            return None

    return _client[MONGODB_DB_NAME]


def get_analysis_collection():
    database = get_database()
    if database is None:
        return None
    return database[ANALYSIS_COLLECTION]


def is_database_configured() -> bool:
    return bool(MONGODB_URI and MongoClient is not None)


def serialize_history_entry(document: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": str(document.get("_id", "")),
        "createdAt": document.get("createdAt", datetime.now(timezone.utc)).isoformat(),
        "description": document.get("description", ""),
        "resumeCount": document.get("resumeCount", 0),
        "bestResume": document.get("bestResume", "No matching resume"),
        "bestScore": document.get("bestScore", 0),
        "results": document.get("results", []),
    }


def save_analysis_history(
    *,
    description: str,
    resume_count: int,
    best_match: dict[str, Any] | None,
    results: list[dict[str, Any]],
    user_email: str = "",
) -> dict[str, Any] | None:
    collection = get_analysis_collection()
    if collection is None:
        return None

    document = {
        "createdAt": datetime.now(timezone.utc),
        "userEmail": user_email,
        "description": description,
        "resumeCount": resume_count,
        "resumeFilenames": [r["filename"] for r in results if "filename" in r],
        "bestResume": best_match.get("filename", "No matching resume") if best_match else "No matching resume",
        "bestScore": best_match.get("match_score", 0) if best_match else 0,
        "bestMatch": best_match,
        "results": results,
    }

    try:
        insert_result = collection.insert_one(document)
        document["_id"] = insert_result.inserted_id
        return serialize_history_entry(document)
    except Exception:
        return None


def get_analysis_history(limit: int = 10) -> list[dict[str, Any]]:
    collection = get_analysis_collection()
    if collection is None:
        return []

    try:
        documents = collection.find().sort("createdAt", DESCENDING).limit(limit)
        return [serialize_history_entry(document) for document in documents]
    except Exception:
        return []


def register_user(email: str, password: str) -> dict[str, Any] | None:
    collection = get_database()
    if collection is None or bcrypt is None:
        return None
    users = collection[USERS_COLLECTION]
    if users.find_one({"email": email}):
        return {"error": "Email already registered"}
    hashed = bcrypt.hashpw(password.encode(), bcrypt.gensalt())
    result = users.insert_one({
        "email": email,
        "password": hashed,
        "createdAt": datetime.now(timezone.utc)
    })
    return {"id": str(result.inserted_id), "email": email}


def login_user(email: str, password: str) -> dict[str, Any] | None:
    collection = get_database()
    if collection is None or bcrypt is None:
        return None
    user = collection[USERS_COLLECTION].find_one({"email": email})
    if not user:
        return {"error": "Invalid email or password"}
    if not bcrypt.checkpw(password.encode(), user["password"]):
        return {"error": "Invalid email or password"}
    return {"id": str(user["_id"]), "email": user["email"]}


def clear_analysis_history() -> int:
    collection = get_analysis_collection()
    if collection is None:
        return 0

    try:
        result = collection.delete_many({})
        return result.deleted_count
    except Exception:
        return 0
