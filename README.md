# Resume Match Finder

A full-stack web application that allows users to upload a resume (PDF or DOCX) and paste a job description. The system analyzes both inputs and calculates a matching percentage using Natural Language Processing (NLP) techniques.

## Features
- **Frontend**: Built with React and pure CSS for a stunning, glassmorphism-inspired UI.
- **Backend**: Built with FastAPI for high-performance API endpoints.
- **NLP Engine**: Uses TF-IDF vectorization and Cosine Similarity to calculate the match percentage between the resume and the job description.
- **Keyword Extraction**: Identifies matching skills and highlights missing skills to provide actionable feedback.
- **AI Suggestions**: Offers basic improvement suggestions based on your match score.

## Project Structure
- `/frontend`: Contains the React UI.
- `/backend`: Contains the FastAPI server and NLP logic.

## Getting Started

### 1. Start the Backend
The backend runs on Python 3. You need to create a virtual environment, install dependencies, and download necessary NLTK data.

```bash
cd backend
python -m venv venv

# On Windows:
.\venv\Scripts\activate
# On Mac/Linux:
source venv/bin/activate

pip install -r requirements.txt
python -m nltk.downloader punkt stopwords punkt_tab

uvicorn main:app --reload
```
The backend will run on `http://localhost:8000`.

### Optional: Connect MongoDB Atlas
The app can store every analyzed job description and resume-ranking result in MongoDB Atlas.

1. Copy `backend/.env.example` to `backend/.env`.
2. Replace the placeholder URI with your MongoDB Atlas connection string:

```env
MONGODB_URI=mongodb+srv://username:password@cluster-url/?retryWrites=true&w=majority
MONGODB_DB_NAME=resume_match_finder
```

3. Restart the backend.

The backend stores records in the `analysis_history` collection. If `MONGODB_URI` is not set, the frontend still works and uses local browser storage as a fallback.

### 2. Start the Frontend
The frontend is powered by Vite and React.

```bash
cd frontend
npm install
npm run dev
```
The frontend will run on `http://localhost:5173`. Open this URL in your browser to start using the app.

## Technologies Used
- **Frontend**: React, Vite, CSS Variables (Custom Design System)
- **Backend**: Python, FastAPI, PyPDF2, python-docx
- **Machine Learning / NLP**: scikit-learn (TF-IDF), NLTK (Tokenization, Stopwords)
