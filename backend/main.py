import io
import math
from collections import Counter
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

SKILL_SECTIONS = {"skills", "experience", "education", "projects", "certifications", "summary", "objective", "technologies", "tools", "languages"}

def boost_important_sections(text: str) -> str:
    """Repeat skills/experience section content 3x to give it more weight in TF-IDF."""
    lines = text.splitlines()
    result = []
    in_important = False
    for line in lines:
        result.append(line)
        stripped = line.strip().lower().rstrip(':')
        if stripped in SKILL_SECTIONS:
            in_important = True
        elif in_important and stripped == "":
            in_important = False
        elif in_important:
            result.append(line)  # repeat important lines twice extra
            result.append(line)
    return "\n".join(result)

def extract_text_from_pdf(file_content: bytes) -> str:
    pdf_reader = PyPDF2.PdfReader(io.BytesIO(file_content))
    text = ""
    for page in pdf_reader.pages:
        text += page.extract_text() or ""
    return boost_important_sections(text)

def extract_text_from_docx(file_content: bytes) -> str:
    doc = docx.Document(io.BytesIO(file_content))
    text = "\n".join(p.text for p in doc.paragraphs)
    return boost_important_sections(text)

_stop_words = None

def get_stop_words() -> set:
    global _stop_words
    if _stop_words is None:
        _stop_words = set(stopwords.words('english'))
    return _stop_words

def tokenize(text: str) -> list:
    sw = get_stop_words()
    return [w for w in word_tokenize(text.lower()) if w.isalpha() and w not in sw and len(w) > 1]

def ngrams(tokens: list, n: int) -> list:
    return [" ".join(tokens[i:i+n]) for i in range(len(tokens) - n + 1)]

def extract_keywords(text: str) -> set:
    t = tokenize(text)
    return set(t) | set(ngrams(t, 2)) | set(ngrams(t, 3))

def preprocess_text(text: str) -> str:
    return " ".join(tokenize(text))

# Signal 1: frequency-weighted keyword coverage
def sig_keyword_coverage(job_tokens: list, resume_tokens: list) -> float:
    job_freq = Counter(job_tokens)
    resume_set = set(resume_tokens)
    total = sum(job_freq.values())
    if not total:
        return 0.0
    return sum(f for w, f in job_freq.items() if w in resume_set) / total

# Signal 2: unigram TF-IDF cosine
def sig_tfidf_unigram(cj: str, cr: str) -> float:
    try:
        m = TfidfVectorizer(ngram_range=(1,1), sublinear_tf=True).fit_transform([cj, cr])
        return float(cosine_similarity(m[0:1], m[1:2])[0][0])
    except Exception:
        return 0.0

# Signal 3: bigram+trigram TF-IDF cosine — phrase-level match
def sig_tfidf_phrase(cj: str, cr: str) -> float:
    try:
        m = TfidfVectorizer(ngram_range=(2,3), sublinear_tf=True).fit_transform([cj, cr])
        return float(cosine_similarity(m[0:1], m[1:2])[0][0])
    except Exception:
        return 0.0

# Signal 4: Jaccard on unique tokens
def sig_jaccard(job_tokens: list, resume_tokens: list) -> float:
    a, b = set(job_tokens), set(resume_tokens)
    if not a or not b:
        return 0.0
    return len(a & b) / len(a | b)

# Signal 5: rare keyword bonus — job keywords that appear rarely in resume penalise more
def sig_rare_keyword(job_tokens: list, resume_tokens: list) -> float:
    resume_freq = Counter(resume_tokens)
    score, total = 0.0, 0
    for word in set(job_tokens):
        total += 1
        count = resume_freq.get(word, 0)
        score += min(count / 2.0, 1.0)   # cap at 1 per keyword
    return score / total if total else 0.0

def extract_resume_text(resume: UploadFile, content: bytes) -> str:
    filename = resume.filename.lower()
    if filename.endswith('.pdf'):
        return extract_text_from_pdf(content)
    if filename.endswith('.docx'):
        return extract_text_from_docx(content)
    raise ValueError("Unsupported file format. Please upload PDF or DOCX.")

def calculate_match(resume_text: str, job_description: str) -> dict:
    cj = preprocess_text(job_description)
    cr = preprocess_text(resume_text)
    jt = tokenize(job_description)
    rt = tokenize(resume_text)
    job_kw = extract_keywords(job_description)
    res_kw = extract_keywords(resume_text)

    matched = sorted(job_kw & res_kw)
    missing = sorted(job_kw - res_kw)

    s1 = sig_keyword_coverage(jt, rt)   # 0-1
    s2 = sig_tfidf_unigram(cj, cr)      # 0-1
    s3 = sig_tfidf_phrase(cj, cr)       # 0-1
    s4 = sig_jaccard(jt, rt)            # 0-1
    s5 = sig_rare_keyword(jt, rt)       # 0-1

    # weighted blend — coverage + phrase signals dominate
    raw = (s1 * 0.30) + (s2 * 0.20) + (s3 * 0.25) + (s4 * 0.15) + (s5 * 0.10)

    # aggressive curve — small raw differences become large score gaps
    match_score = round(min(math.pow(raw, 0.55) * 100, 100.0), 2)

    return {
        "match_score": match_score,
        "matched_keywords": [k for k in matched if len(k.split()) == 1][:30],
        "missing_keywords": [k for k in missing if len(k.split()) == 1][:30],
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
