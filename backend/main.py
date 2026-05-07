import io
from fastapi import FastAPI, UploadFile, File, Form
from pydantic import BaseModel
from fastapi.middleware.cors import CORSMiddleware
import PyPDF2
import docx
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.metrics.pairwise import cosine_similarity
import nltk
from nltk.corpus import stopwords
from nltk.tokenize import word_tokenize
from db import clear_analysis_history, get_analysis_history, is_database_configured, save_analysis_history, register_user, login_user

# We downloaded punkt and stopwords during setup
# nltk.download('punkt')
# nltk.download('stopwords')

app = FastAPI()

@app.on_event("startup")
def on_startup():
    from db import get_database
    db = get_database()
    if db is not None:
        try:
            db.client.admin.command("ping")
            print("MongoDB connected successfully")
        except Exception as e:
            print(f"MongoDB connection failed: {e}")
    else:
        print("MongoDB not configured or pymongo not installed")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

def extract_text_from_pdf(file_content: bytes) -> str:
    pdf_reader = PyPDF2.PdfReader(io.BytesIO(file_content))
    text = ""
    for page in pdf_reader.pages:
        text += page.extract_text() or ""
    return text

def extract_text_from_docx(file_content: bytes) -> str:
    doc = docx.Document(io.BytesIO(file_content))
    text = ""
    for paragraph in doc.paragraphs:
        text += paragraph.text + "\n"
    return text

def preprocess_text(text: str) -> str:
    text = text.lower()
    tokens = word_tokenize(text)
    stop_words = set(stopwords.words('english'))
    clean_tokens = [word for word in tokens if word.isalpha() and word not in stop_words]
    return " ".join(clean_tokens)

def extract_keywords(text: str) -> set:
    tokens = word_tokenize(text.lower())
    stop_words = set(stopwords.words('english'))
    words = [w for w in tokens if w.isalpha() and w not in stop_words]
    unigrams = set(words)
    bigrams = {f"{words[i]} {words[i+1]}" for i in range(len(words) - 1)}
    return unigrams | bigrams

def extract_resume_text(resume: UploadFile, content: bytes) -> str:
    filename = resume.filename.lower()
    if filename.endswith('.pdf'):
        return extract_text_from_pdf(content)
    if filename.endswith('.docx'):
        return extract_text_from_docx(content)
    raise ValueError("Unsupported file format. Please upload PDF or DOCX.")

def calculate_match(resume_text: str, job_description: str) -> dict:
    clean_resume = preprocess_text(resume_text)
    clean_job_desc = preprocess_text(job_description)

    job_keywords = extract_keywords(job_description)
    resume_keywords = extract_keywords(resume_text)

    matched_keywords = sorted(job_keywords.intersection(resume_keywords))
    missing_keywords = sorted(job_keywords.difference(resume_keywords))

    keyword_match_percent = len(matched_keywords) / len(job_keywords) if job_keywords else 0

    # TF-IDF cosine similarity — fit per pair for accurate per-resume scoring
    try:
        vectorizer = TfidfVectorizer(ngram_range=(1, 2), sublinear_tf=True)
        tfidf_matrix = vectorizer.fit_transform([clean_job_desc, clean_resume])
        similarity = cosine_similarity(tfidf_matrix[0:1], tfidf_matrix[1:2])[0][0]
    except ValueError:
        similarity = 0

    # Weighted blend — amplify spread by squaring keyword ratio
    raw_score = (similarity * 0.5) + (keyword_match_percent ** 0.85 * 0.5)
    match_score = round(min(raw_score * 100, 100.0), 2)

    return {
        "match_score": match_score,
        "matched_keywords": [kw for kw in matched_keywords if len(kw.split()) == 1][:30],
        "missing_keywords": [kw for kw in missing_keywords if len(kw.split()) == 1][:30],
    }

class AuthRequest(BaseModel):
    email: str
    password: str


@app.post("/api/register")
async def register(body: AuthRequest):
    result = register_user(body.email, body.password)
    if result is None:
        return {"error": "Database not configured"}
    return result


@app.post("/api/login")
async def login(body: AuthRequest):
    result = login_user(body.email, body.password)
    if result is None:
        return {"error": "Database not configured"}
    return result


@app.post("/api/analyze")
async def analyze_resume(
    resume: UploadFile = File(...),
    job_description: str = Form(...),
    user_email: str = Form(default="")
):
    content = await resume.read()
    try:
        resume_text = extract_resume_text(resume, content)
    except ValueError:
        return {"error": "Unsupported file format. Please upload PDF or DOCX."}

    match_result = calculate_match(resume_text, job_description)
    result = {
        "filename": resume.filename,
        **match_result
    }
    history_entry = save_analysis_history(
        description=job_description,
        resume_count=1,
        best_match=result,
        results=[result],
        user_email=user_email
    )

    return {
        **match_result,
        "history_entry": history_entry,
        "database_configured": is_database_configured()
    }

@app.post("/api/analyze-multiple")
async def analyze_resumes(
    resumes: list[UploadFile] = File(...),
    job_description: str = Form(...),
    user_email: str = Form(default="")
):
    results = []

    for resume in resumes:
        content = await resume.read()
        try:
            resume_text = extract_resume_text(resume, content)
            match_result = calculate_match(resume_text, job_description)
            results.append({
                "filename": resume.filename,
                **match_result
            })
        except ValueError:
            results.append({
                "filename": resume.filename,
                "error": "Unsupported file format. Please upload PDF or DOCX."
            })

    valid_results = [result for result in results if "match_score" in result]
    invalid_results = [result for result in results if "match_score" not in result]
    sorted_results = sorted(valid_results, key=lambda result: result["match_score"], reverse=True)

    response = {
        "results": sorted_results + invalid_results,
        "best_match": sorted_results[0] if sorted_results else None,
        "database_configured": is_database_configured()
    }

    history_entry = save_analysis_history(
        description=job_description,
        resume_count=len(resumes),
        best_match=response["best_match"],
        results=response["results"],
        user_email=user_email
    )
    response["history_entry"] = history_entry

    return response

@app.get("/api/analysis-history")
async def analysis_history():
    return {
        "history": get_analysis_history(),
        "database_configured": is_database_configured()
    }

@app.delete("/api/analysis-history")
async def delete_analysis_history():
    deleted_count = clear_analysis_history()
    return {
        "deleted_count": deleted_count,
        "database_configured": is_database_configured()
    }
