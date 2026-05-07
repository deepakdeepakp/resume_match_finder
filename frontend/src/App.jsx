import { useEffect, useState } from 'react';
import './index.css';

const DESCRIPTION_HISTORY_KEY = 'resume_match_description_history';
const API_BASE_URL = 'http://127.0.0.1:8000';

const persistLocalHistory = (nextHistory) => {
  localStorage.setItem(DESCRIPTION_HISTORY_KEY, JSON.stringify(nextHistory));
};

function App() {
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [authMode, setAuthMode] = useState('login'); // 'login' | 'register'
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [authError, setAuthError] = useState(null);
  const [files, setFiles] = useState([]);
  const [lastSelectionCount, setLastSelectionCount] = useState(0);
  const [jobDescription, setJobDescription] = useState('');
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const [databaseConfigured, setDatabaseConfigured] = useState(false);
  const [descriptionHistory, setDescriptionHistory] = useState(() => {
    try {
      const savedHistory = localStorage.getItem(DESCRIPTION_HISTORY_KEY);
      return savedHistory ? JSON.parse(savedHistory) : [];
    } catch {
      return [];
    }
  });

  const handleLogin = async (e) => {
    e.preventDefault();
    setAuthError(null);
    try {
      const endpoint = authMode === 'register' ? '/api/register' : '/api/login';
      const res = await fetch(`${API_BASE_URL}${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      const data = await res.json();
      if (data.error === 'Database not configured') {
        // DB not set up — allow login locally so app still works
        setIsLoggedIn(true);
      } else if (data.error) {
        setAuthError(data.error);
      } else {
        setIsLoggedIn(true);
      }
    } catch {
      // Backend unreachable — still let user in so UI is usable
      setIsLoggedIn(true);
    }
  };

  const handleLogout = () => {
    setIsLoggedIn(false);
    setEmail('');
    setPassword('');
    setAuthError(null);
    setFiles([]);
    setLastSelectionCount(0);
    setJobDescription('');
    setResult(null);
  };

  const getFileKey = (resume) => {
    return `${resume.name}-${resume.size}-${resume.lastModified}`;
  };

  const isSupportedResume = (resume) => {
    return /\.(pdf|docx)$/i.test(resume.name);
  };

  const addResumeFiles = (selectedFiles) => {
    const incomingFiles = Array.from(selectedFiles ?? []);
    const supportedFiles = incomingFiles.filter(isSupportedResume);
    setLastSelectionCount(supportedFiles.length);

    if (incomingFiles.length !== supportedFiles.length) {
      setError('Only PDF and DOCX resumes can be uploaded.');
    } else {
      setError(null);
    }

    if (supportedFiles.length === 0) {
      return;
    }

    setFiles((currentFiles) => {
      const existingKeys = new Set(currentFiles.map(getFileKey));
      const newFiles = supportedFiles.filter((resume) => !existingKeys.has(getFileKey(resume)));
      return [...currentFiles, ...newFiles];
    });
    setResult(null);
  };

  const handleFileChange = (e) => {
    addResumeFiles(e.target.files);
    e.target.value = '';
  };

  const handleFileDrop = (e) => {
    e.preventDefault();
    addResumeFiles(e.dataTransfer.files);
  };

  const handleDragOver = (e) => {
    e.preventDefault();
  };

  const removeResumeFile = (fileKey) => {
    setFiles((currentFiles) => currentFiles.filter((resume) => getFileKey(resume) !== fileKey));
    setResult(null);
  };

  const clearResumeFiles = () => {
    setFiles([]);
    setLastSelectionCount(0);
    setResult(null);
  };

  useEffect(() => {
    const loadDescriptionHistory = async () => {
      try {
        const response = await fetch(`${API_BASE_URL}/api/analysis-history`);
        if (!response.ok) {
          throw new Error('Unable to load saved descriptions.');
        }

        const data = await response.json();
        setDatabaseConfigured(Boolean(data.database_configured));

        if (data.history?.length > 0) {
          setDescriptionHistory(data.history);
          persistLocalHistory(data.history);
        }
      } catch {
        try {
          const savedHistory = localStorage.getItem(DESCRIPTION_HISTORY_KEY);
          setDescriptionHistory(savedHistory ? JSON.parse(savedHistory) : []);
        } catch {
          setDescriptionHistory([]);
        }
      }
    };

    loadDescriptionHistory();
  }, []);

  const saveDescriptionHistory = (analysisResult, savedEntry = null) => {
    const trimmedDescription = jobDescription.trim();
    const newEntry = savedEntry ?? {
      id: `${Date.now()}`,
      createdAt: new Date().toISOString(),
      description: trimmedDescription,
      resumeCount: files.length,
      bestResume: analysisResult.best_match?.filename ?? 'No matching resume',
      bestScore: analysisResult.best_match?.match_score ?? 0
    };

    setDescriptionHistory((currentHistory) => {
      const nextHistory = [newEntry, ...currentHistory].slice(0, 10);
      persistLocalHistory(nextHistory);
      return nextHistory;
    });
  };

  const clearDescriptionHistory = async () => {
    try {
      await fetch(`${API_BASE_URL}/api/analysis-history`, {
        method: 'DELETE',
      });
    } catch {
      // Local fallback still clears the visible history.
    }

    localStorage.removeItem(DESCRIPTION_HISTORY_KEY);
    setDescriptionHistory([]);
  };

  const handleAnalyze = async () => {
    if (files.length === 0 || !jobDescription.trim()) {
      setError('Please upload at least one resume and provide a job description.');
      return;
    }

    setError(null);
    setLoading(true);

    const formData = new FormData();
    files.forEach((resume) => {
      formData.append('resumes', resume);
    });
    formData.append('job_description', jobDescription);
    formData.append('user_email', email);

    try {
      const response = await fetch(`${API_BASE_URL}/api/analyze-multiple`, {
        method: 'POST',
        body: formData,
      });

      if (!response.ok) {
        throw new Error('Analysis failed. Please try again.');
      }

      const data = await response.json();
      if (data.error) {
        setError(data.error);
        setResult(null);
      } else {
        setResult(data);
        setDatabaseConfigured(Boolean(data.database_configured));
        saveDescriptionHistory(data, data.history_entry);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const renderSuggestions = (matchScore, missingKeywords) => {
    if (matchScore >= 80) {
      return 'Excellent match! This resume aligns very well with the role. Consider tailoring a few specific accomplishments to make it stand out even more.';
    } else if (matchScore >= 50) {
      return `Good potential. To improve this resume, try incorporating some missing keywords like ${missingKeywords.slice(0, 3).join(', ')} into the experience bullet points if that background exists.`;
    } else {
      return 'Low match. This role might require different core skills. Focus on the missing skills or choose a resume that better aligns with the description.';
    }
  };

  const getValidResumeResults = () => {
    return result?.results?.filter((resume) => resume.match_score !== undefined) ?? [];
  };

  const getAnalyzerStats = () => {
    const validResults = getValidResumeResults();
    const totalScore = validResults.reduce((sum, resume) => sum + resume.match_score, 0);
    const averageScore = validResults.length > 0 ? Math.round(totalScore / validResults.length) : 0;
    const strongMatches = validResults.filter((resume) => resume.match_score >= 70).length;

    return {
      averageScore,
      strongMatches,
      totalAnalyzed: validResults.length,
      totalSelected: files.length
    };
  };

  if (!isLoggedIn) {
    return (
      <div className="login-container">
        <div className="login-card">
          <div className="header">
            <h1>{authMode === 'register' ? 'Create Account' : 'Welcome Back'}</h1>
            <p>{authMode === 'register' ? 'Register for Resume Match Finder' : 'Log in to Resume Match Finder'}</p>
          </div>
          <form onSubmit={handleLogin}>
            <div className="form-group">
              <label>Email Address</label>
              <input
                type="email"
                value={email}
                onChange={e => setEmail(e.target.value)}
                required
                className="login-input"
                placeholder="Enter your email"
              />
            </div>
            <div className="form-group">
              <label>Password</label>
              <input
                type="password"
                value={password}
                onChange={e => setPassword(e.target.value)}
                required
                className="login-input"
                placeholder="Enter your password"
              />
            </div>
            {authError && <p style={{ color: 'var(--error-color)', marginBottom: '0.5rem' }}>{authError}</p>}
            <button type="submit" className="analyze-btn" style={{ marginTop: '1rem' }}>
              {authMode === 'register' ? 'Register' : 'Log In'}
            </button>
          </form>
          <p style={{ textAlign: 'center', marginTop: '1rem', color: 'var(--text-secondary)' }}>
            {authMode === 'register' ? 'Already have an account?' : "Don't have an account?"}{' '}
            <button
              type="button"
              onClick={() => { setAuthMode(authMode === 'register' ? 'login' : 'register'); setAuthError(null); }}
              style={{ background: 'none', border: 'none', color: 'var(--accent-color)', cursor: 'pointer', textDecoration: 'underline' }}
            >
              {authMode === 'register' ? 'Log In' : 'Register'}
            </button>
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="app-container">
      <header className="header" style={{ position: 'relative' }}>
        <button
          onClick={handleLogout}
          style={{
            position: 'absolute',
            top: 0,
            right: 0,
            background: 'transparent',
            border: '1px solid var(--card-border)',
            color: 'var(--text-secondary)',
            padding: '0.5rem 1rem',
            borderRadius: '8px',
            cursor: 'pointer'
          }}
        >
          Logout
        </button>
        <h1>Resume Match Finder</h1>
        <p>AI-powered resume ranking for your dream job</p>
      </header>

      <main className="dashboard-layout">
        <section className="input-section">
          <div className="form-group">
            <label>1. Upload Resumes (PDF or DOCX)</label>
            <div
              className="file-upload-wrapper"
              onDrop={handleFileDrop}
              onDragOver={handleDragOver}
            >
              <input
                id="resume-upload-input"
                type="file"
                accept=".pdf,.docx"
                multiple
                onChange={handleFileChange}
              />
              <div>
                <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ color: 'var(--accent-color)' }}>
                  <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
                  <polyline points="17 8 12 3 7 8"></polyline>
                  <line x1="12" y1="3" x2="12" y2="15"></line>
                </svg>
                <p style={{ marginTop: '10px', color: 'var(--text-secondary)' }}>
                  Click or drag and drop to upload multiple resumes
                </p>
                <span className="upload-hint">If your picker selects only one file, use Add more resumes below to append the next one.</span>
              </div>
            </div>
            {files.length > 0 && (
              <div className="selected-files">
                <div className="selected-summary">
                  <div className="selected-count">{files.length}</div>
                  <div>
                    <strong>Resumes selected</strong>
                    <span>
                      {lastSelectionCount} file{lastSelectionCount === 1 ? '' : 's'} added in the last selection
                    </span>
                  </div>
                  <button type="button" className="clear-files-btn" onClick={clearResumeFiles}>
                    Clear all
                  </button>
                </div>
                <label className="secondary-upload-btn" htmlFor="resume-upload-input">
                  Add more resumes
                </label>
                {files.map((resume) => (
                  <div key={getFileKey(resume)} className="file-name-row">
                    <span className="file-name">{resume.name}</span>
                    <button
                      type="button"
                      className="remove-file-btn"
                      onClick={() => removeResumeFile(getFileKey(resume))}
                    >
                      Remove
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="form-group">
            <label>2. Paste Job Description</label>
            <textarea
              placeholder="Paste the requirements and responsibilities here..."
              value={jobDescription}
              onChange={(e) => setJobDescription(e.target.value)}
            ></textarea>
          </div>

          <div className="description-history">
            <div className="history-header">
              <div>
                <h3>Saved Descriptions</h3>
                <p>
                  {descriptionHistory.length} stored analysis records
                  {databaseConfigured ? ' · MongoDB Atlas' : ' · Local storage'}
                </p>
              </div>
              {descriptionHistory.length > 0 && (
                <button type="button" onClick={clearDescriptionHistory}>
                  Clear
                </button>
              )}
            </div>
            {descriptionHistory.length > 0 ? (
              <div className="history-list">
                {descriptionHistory.map((entry) => (
                  <button
                    type="button"
                    className="history-item"
                    key={entry.id}
                    onClick={() => setJobDescription(entry.description)}
                  >
                    <span className="history-date">
                      {new Date(entry.createdAt).toLocaleString()}
                    </span>
                    <strong>{Math.round(entry.bestScore)}% - {entry.bestResume}</strong>
                    <span>{entry.resumeCount} resumes compared</span>
                    <p>{entry.description}</p>
                  </button>
                ))}
              </div>
            ) : (
              <p className="history-empty">Descriptions will be saved after each analysis.</p>
            )}
          </div>

          {error && <p style={{ color: 'var(--error-color)', marginBottom: '1rem' }}>{error}</p>}

          <button
            className="analyze-btn"
            onClick={handleAnalyze}
            disabled={loading}
          >
            {loading ? (
              <span style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '10px' }}>
                <span className="loader"></span> Analyzing...
              </span>
            ) : 'Find Best Resume'}
          </button>
        </section>

        <section className="result-section">
          {result ? (
            <div className="results-content">
              {result.best_match && (
                <div className="score-container">
                  <div className="best-match-label">Best Matching Resume</div>
                  <h2 className="best-match-name">{result.best_match.filename}</h2>
                  <div className="score-circle" style={{ '--percentage': `${result.best_match.match_score}%` }}>
                    <span style={{ color: result.best_match.match_score >= 70 ? 'var(--success-color)' : result.best_match.match_score >= 40 ? 'var(--warning-color)' : 'var(--error-color)' }}>
                      {Math.round(result.best_match.match_score)}%
                    </span>
                  </div>
                  <div className="score-label">Highest Match Score</div>
                </div>
              )}

              {result.results?.length > 0 && (
                <>
                  <div className="resume-analyzer">
                    <div className="analyzer-header">
                      <div>
                        <h3>Resume Weightage Analyzer</h3>
                        <p>{getAnalyzerStats().totalSelected} selected, {getAnalyzerStats().totalAnalyzed} analyzed</p>
                      </div>
                      <div className="average-pill">
                        <span>{getAnalyzerStats().averageScore}%</span>
                        Average
                      </div>
                    </div>

                    <div className="analyzer-stats">
                      <div>
                        <strong>{getAnalyzerStats().totalSelected}</strong>
                        <span>Selected</span>
                      </div>
                      <div>
                        <strong>{getAnalyzerStats().strongMatches}</strong>
                        <span>Strong Matches</span>
                      </div>
                      <div>
                        <strong>{result.best_match ? `${Math.round(result.best_match.match_score)}%` : '0%'}</strong>
                        <span>Top Weightage</span>
                      </div>
                    </div>

                    <div className="score-comparison-chart">
                      {getValidResumeResults().map((resume, index) => (
                        <div key={`${resume.filename}-chart-${index}`} className="score-column-wrap">
                          <div className="score-column-area">
                            <div
                              className={`score-column ${index === 0 ? 'top-score' : ''}`}
                              style={{ height: `${Math.min(Math.max(resume.match_score, 4), 100)}%` }}
                            >
                              <span>{Math.round(resume.match_score)}%</span>
                            </div>
                          </div>
                          <p>{resume.filename}</p>
                        </div>
                      ))}
                    </div>

                    <div className="weightage-bars">
                      {getValidResumeResults().map((resume, index) => (
                        <div key={`${resume.filename}-bar-${index}`} className="weightage-row">
                          <div className="weightage-row-top">
                            <span>{resume.filename}</span>
                            <strong>{Math.round(resume.match_score)}%</strong>
                          </div>
                          <div className="weightage-track">
                            <div
                              className="weightage-fill"
                              style={{ width: `${Math.min(Math.max(resume.match_score, 0), 100)}%` }}
                            ></div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="resume-ranking">
                    <h3>Resume Ranking</h3>
                    {result.results.map((resume, index) => (
                      <div key={`${resume.filename}-${index}`} className="resume-rank-item">
                        <div>
                          <span className="rank-number">#{index + 1}</span>
                          <strong>{resume.filename}</strong>
                          {resume.error && <p className="rank-error">{resume.error}</p>}
                        </div>
                        {resume.match_score !== undefined && (
                          <span className="rank-score">{Math.round(resume.match_score)}%</span>
                        )}
                      </div>
                    ))}
                  </div>
                </>
              )}

              {result.best_match && (
                <>
                  <div className="keywords-section">
                    <h3>
                      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ color: 'var(--success-color)' }}>
                        <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"></path>
                        <polyline points="22 4 12 14.01 9 11.01"></polyline>
                      </svg>
                      Matched Skills
                    </h3>
                    <div className="tags">
                      {result.best_match.matched_keywords.length > 0 ? (
                        result.best_match.matched_keywords.map((kw, i) => (
                          <span key={i} className="tag matched">{kw}</span>
                        ))
                      ) : (
                        <span style={{ color: 'var(--text-secondary)' }}>No significant matches found.</span>
                      )}
                    </div>
                  </div>

                  <div className="keywords-section">
                    <h3>
                      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ color: 'var(--error-color)' }}>
                        <circle cx="12" cy="12" r="10"></circle>
                        <line x1="15" y1="9" x2="9" y2="15"></line>
                        <line x1="9" y1="9" x2="15" y2="15"></line>
                      </svg>
                      Missing Skills
                    </h3>
                    <div className="tags">
                      {result.best_match.missing_keywords.length > 0 ? (
                        result.best_match.missing_keywords.map((kw, i) => (
                          <span key={i} className="tag missing">{kw}</span>
                        ))
                      ) : (
                        <span style={{ color: 'var(--text-secondary)' }}>This resume has all the required skills!</span>
                      )}
                    </div>
                  </div>

                  <div className="suggestions">
                    <h3>AI Suggestions</h3>
                    <p>{renderSuggestions(result.best_match.match_score, result.best_match.missing_keywords)}</p>
                  </div>
                </>
              )}
            </div>
          ) : (
            <div className="empty-state">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="12" cy="12" r="10"></circle>
                <line x1="12" y1="16" x2="12" y2="12"></line>
                <line x1="12" y1="8" x2="12.01" y2="8"></line>
              </svg>
              <h2>No analysis yet</h2>
              <p style={{ marginTop: '0.5rem' }}>Upload resumes and the job description, then click Find Best Resume to see the highest match and ranking.</p>
            </div>
          )}
        </section>
      </main>
    </div>
  );
}

export default App;
