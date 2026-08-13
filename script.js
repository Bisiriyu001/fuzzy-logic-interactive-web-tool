// --- Global Variables ---
// Consent state
const consent = { agreed: false, analytics: true };
function getDeviceClass() {
    const w = window.innerWidth;
    if (w <= 767) return 'mobile';
    if (w <= 1024) return 'tablet';
    return 'desktop';
}
// --- Simple sanitizer to prevent HTML injection ---
function sanitizeFreeText(text) {
    // Replace < and > to prevent HTML injection
    return String(text || '').replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function clamp100(str) {
    if (!str) return "";
    const s = sanitizeFreeText(str.trim());
    return s.length <= 100 ? s : s.slice(0, 100);
}

function toIntInRange(val, min, max) {
    const n = parseInt(val, 10);
    if (Number.isNaN(n)) return null;
    return (n < min || n > max) ? null : n;
}
let preQuizFinalScore = null, postQuizFinalScore = null;
let moduleStartTime = null, currentModule = null;
let warmupCompleted = false;
let answeredCurrentQuestion = false;

// New variables for enhanced analytics
const sessionId = crypto.randomUUID();
const appVersion = 'v1.0.0';
let step2StartTime = null;
let totalComparisons = 0;
let comparisonLog = [];
let reasoningPanelOpens = 0; // New: Tracks transparency use

// New: Idle Guard for Active Time Tracking
let lastActivity = Date.now();
let activeMs = 0;
['mousemove', 'keydown', 'click', 'touchstart'].forEach(ev =>
    window.addEventListener(ev, () => lastActivity = Date.now()));
setInterval(() => {
    // Only count time if the main tool is visible and user is active
    if (document.getElementById('main-tool-section') && !document.getElementById('main-tool-section').classList.contains('hidden-section')) {
        if (Date.now() - lastActivity < 60000) { // 60-second idle threshold
            activeMs += 1000;
        }
    }
}, 1000);

/**
 * Displays a custom message box to the user.
 * @param {string} message - The message text to display.
 * @param {string} type - 'success', 'error', or 'info' for styling.
 */
function showMessage(message, type) {
    let msgBox = document.getElementById('message-box');
    if (!msgBox) {
        msgBox = document.createElement('div');
        msgBox.id = 'message-box';
        Object.assign(msgBox.style, {
            position: 'fixed', top: '20px', left: '50%', transform: 'translateX(-50%)',
            padding: '10px 20px', borderRadius: '5px', color: 'white',
            fontWeight: 'bold', zIndex: '3000', display: 'none'
        });
        document.body.appendChild(msgBox);
    }
    msgBox.textContent = message;
    msgBox.style.display = 'block';
    if (type === 'success') msgBox.style.backgroundColor = '#28a745';
    else if (type === 'error') msgBox.style.backgroundColor = '#dc3545';
    else msgBox.style.backgroundColor = '#17a2b8';
    setTimeout(() => { msgBox.style.display = 'none'; }, 3000);
}

/**
 * Advanced Levenshtein function that also returns the specific edits.
 * @param {string} s1 - The first string.
 * @param {string} s2 - The second string.
 * @returns {object} An object containing the distance and an array of edits.
 */

function levenshteinWithEdits(s1, s2) {
    let dp = Array(s2.length + 1).fill(null).map(() => Array(s1.length + 1).fill(null));
    for (let i = 0; i <= s1.length; i++) { dp[0][i] = i; }
    for (let j = 0; j <= s2.length; j++) { dp[j][0] = j; }

    for (let j = 1; j <= s2.length; j++) {
        for (let i = 1; i <= s1.length; i++) {
            const cost = s1[i - 1] === s2[j - 1] ? 0 : 1;
            dp[j][i] = Math.min(
                dp[j][i - 1] + 1,        // Deletion
                dp[j - 1][i] + 1,        // Insertion
                dp[j - 1][i - 1] + cost  // Substitution
            );
        }
    }

    let edits = [];
    let i = s1.length;
    let j = s2.length;
    while (i > 0 || j > 0) {
        const cost = (i > 0 && j > 0 && s1[i - 1] === s2[j - 1]) ? 0 : 1;
        const insertionCost = (j > 0) ? dp[j - 1][i] : Infinity;
        const deletionCost = (i > 0) ? dp[j][i - 1] : Infinity;
        const substitutionCost = (i > 0 && j > 0) ? dp[j - 1][i - 1] : Infinity;

        if (substitutionCost <= insertionCost && substitutionCost <= deletionCost) {
            if (cost === 1) edits.unshift(`substituting '${s1[i - 1]}' for '${s2[j - 1]}'`);
            i--; j--;
        } else if (insertionCost < deletionCost) {
            edits.unshift(`inserting '${s2[j - 1]}'`);
            j--;
        } else {
            edits.unshift(`deleting '${s1[i - 1]}'`);
            i--;
        }
    }
    return { distance: dp[s2.length][s1.length], edits: edits };
}


function calculateSimilarityPercentage(s1, s2, distance) {
    // The longest word is used as a baseline to normalize the score.
    // This prevents short words with few edits from appearing disproportionately dissimilar.
    const maxLength = Math.max(s1.length, s2.length);
    if (maxLength === 0) return 100; // Prevent division by zero if both strings are empty
    return ((1 - (distance / maxLength)) * 100);
}

// --- Main Application Logic ---
document.addEventListener('DOMContentLoaded', () => {
    // Consent UI wiring
    const agreeBox = document.getElementById('consent-agree');
    const analyticsBox = document.getElementById('consent-analytics');
    if (agreeBox) agreeBox.addEventListener('change', () => { consent.agreed = agreeBox.checked; });
    if (analyticsBox) analyticsBox.addEventListener('change', () => { consent.analytics = analyticsBox.checked; });

    // --- SUS Questionnaire Logic ---
    function populateSUSQuestions() {
        const susContainer = document.getElementById('sus-questionnaire');
        const susQuestions = [
            "I think that I would like to use this tool frequently.",
            "I found the tool unnecessarily complex.",
            "I thought the tool was easy to use.",
            "I think that I would need the support of a technical person to be able to use this tool.",
            "I found the various functions in this tool were well integrated.",
            "I thought there was too much inconsistency in this tool.",
            "I would imagine that most people would learn to use this tool very quickly.",
            "I found the tool very cumbersome to use.",
            "I felt very confident using the tool.",
            "I needed to learn a lot of things before I could get going with this tool."
        ];

        susQuestions.forEach((q, i) => {
            const item = document.createElement('div');
            item.className = 'sus-item';
            item.innerHTML = `
                <p>${i + 1}. ${q}</p>
                <div class="sus-options" id="sus-q${i + 1}">
                    <label><input type="radio" name="sus${i + 1}" value="1"> 1</label>
                    <label><input type="radio" name="sus${i + 1}" value="2"> 2</label>
                    <label><input type="radio" name="sus${i + 1}" value="3"> 3</label>
                    <label><input type="radio" name="sus${i + 1}" value="4"> 4</label>
                    <label><input type="radio" name="sus${i + 1}" value="5"> 5</label>
                </div>
            `;
            susContainer.appendChild(item);
        });
    }
    // Move SUS questionnaire population to the top of DOMContentLoaded
    populateSUSQuestions();

    // --- Feedback Submission (local only, no backend) ---
    function wireUpFeedbackSubmission() {
        const submitBtn = document.getElementById('submit-feedback-button');
        if (!submitBtn) return;
        submitBtn.disabled = false;
        submitBtn.onclick = () => {
            // 1) Consent
            if (!consent.agreed) { showMessage('Please agree to the evaluation to submit your feedback.', 'info'); return; }

            // 2) SUS total
            let susScore = 0, susComplete = true;
            for (let i = 1; i <= 10; i++) {
                const selected = document.querySelector(`input[name="sus${i}"]:checked`);
                if (!selected) { susComplete = false; break; }
                const score = parseInt(selected.value, 10);
                susScore += (i % 2 === 1) ? (score - 1) : (5 - score);
            }
            if (!susComplete) { showMessage('Please answer all 10 rating questions to submit.', 'info'); return; }
            susScore *= 2.5;

            // 3) Other fields (+ caps)
            const ratingRaw = document.getElementById('feedback-rating').value;
            const commentRaw = document.getElementById('feedback-text').value;
            const reflectRaw = document.getElementById('reflection-text').value;

            const commentWordCount = commentRaw.trim().split(/\s+/).filter(Boolean).length;
            const reflectionWordCount = reflectRaw.trim().split(/\s+/).filter(Boolean).length;
            if (!ratingRaw || !commentRaw) { showMessage('Please fill out the rating and comment fields.', 'info'); return; }
            if (commentWordCount > 10) {
                showMessage('Your comment is too long! Please keep it to 10 words or fewer.', 'error');
                const ta = document.getElementById('feedback-text'); ta.classList.add('input-error');
                setTimeout(() => ta.classList.remove('input-error'), 3000);
                return;
            }
            if (reflectionWordCount > 10) {
                showMessage('Your reflection is too long! Please keep it to 10 words or fewer.', 'error');
                const ta = document.getElementById('reflection-text'); ta.classList.add('input-error');
                setTimeout(() => ta.classList.remove('input-error'), 3000);
                return;
            }

            // 4) Redirect (data collection period has ended; nothing is persisted)
            submitBtn.disabled = true;
            submitBtn.textContent = 'Submitting...';
            window.location.href = 'thank-you.html';
        };
    }

    wireUpFeedbackSubmission();

    // --- Element References ---
    const missionOverlay = document.getElementById('mission-overlay');
    const closeMissionButton = document.getElementById('close-mission-button');
    const warmupInput = document.getElementById('warmup-input');
    const warmupResults = document.getElementById('warmup-results');
    const bestMatchSpan = document.getElementById('best-match');
    const similarityScoreSpan = document.getElementById('similarity-score');
    const explanationSpan = document.getElementById('explanation');
    const unlockStep2Button = document.getElementById('unlock-step2-button');
    const word1Input = document.getElementById('word1-input');
    const word2Input = document.getElementById('word2-input');
    const showEditsLink = document.getElementById('show-edits-link');
    const editsExplanation = document.getElementById('edits-explanation');
    const compareButton = document.getElementById('compare-button');
    const resetButton = document.getElementById('reset-button');
    const resultsDisplay = document.getElementById('results-display');
    const step2ResultsBox = document.getElementById('step2-results-box');
    const similarityExplanation = document.getElementById('similarity-explanation');
    const startPreQuizButton = document.getElementById('start-pre-quiz-button');
    const continueToPostQuizButton = document.getElementById('continue-to-post-quiz-button');
    const nextQuestionButton = document.getElementById('next-question-button');
    const retakeQuizButton = document.getElementById('retake-quiz-button');
    const comparisonHistory = document.getElementById('comparison-history');
    const comparisonHistoryLog = document.getElementById('comparison-history-log');
    const submitFeedbackButton = document.getElementById('submit-feedback-button');
    const questionText = document.getElementById('question-text');
    const answerOptionsDiv = document.getElementById('answer-options');
    const quizFeedback = document.getElementById('quiz-feedback');
    const preScoreDisplay = document.getElementById('pre-score-display');
    const postScoreDisplay = document.getElementById('post-score-display');
    const learningGainDisplay = document.getElementById('learning-gain-display');
    const quizContainer = document.getElementById('quiz-container');
    const quizResultsComparison = document.getElementById('quiz-results-comparison');
    const homeContent = document.getElementById('home-content');
    const mainToolSection = document.getElementById('main-tool-section');
    const modulesSection = document.getElementById('modules-section');
    const aboutSection = document.getElementById('about-section');
    const quizSection = document.getElementById('quiz-section');
    const feedbackSection = document.getElementById('feedback-section');
    const missionCompleteSection = document.getElementById('mission-complete-section');
    const showMissionCompleteButton = document.getElementById('show-mission-complete-button');
    const proceedToFeedbackButton = document.getElementById('proceed-to-feedback-button');
    const homeLink = document.getElementById('home-link');
    const modulesLink = document.getElementById('modules-link');
    const aboutLink = document.getElementById('about-link');
    const moduleLinks = document.querySelectorAll('.module-link');
    const moduleContentArea = document.getElementById('module-content-area');
    const explanationModal = document.getElementById('explanation-modal');
    const closeModalButton = document.getElementById('close-modal-button');
    const explanationLinks = document.querySelectorAll('.explanation-link');
    const modalExampleDiv = document.getElementById('modal-example');

    // --- Sentiment Analyzer Element References ---
    const sentimentInput = document.getElementById('sentiment-input');
    const analyzeSentimentButton = document.getElementById('analyze-sentiment-button');
    const sentimentResults = document.getElementById('sentiment-results');
    const highlightedSentence = document.getElementById('highlighted-sentence');
    const sentimentScoreboard = document.getElementById('sentiment-scoreboard');
    const finalVibeEmoji = document.getElementById('final-vibe-emoji');

    // --- Sentiment Keyword Lists ---
    const positiveWords = ["good", "great", "love", "excellent", "happy", "best", "nice", "awesome", "fantastic"];
    const negativeWords = ["bad", "terrible", "hate", "awful", "sad", "worst", "not", "poor", "boring"];

    /**
     * Analyzes a sentence for sentiment based on keyword lists.
     * @param {string} sentence - The user's input sentence.
     * @returns {object} An object with the score and the found keywords.
     */
    function analyzeSentiment(sentence) {
        const words = sentence.toLowerCase().replace(/[^\w\s]/g, '').split(/\s+/);
        let positiveScore = 0;
        let negativeScore = 0;
        const foundPositive = [];
        const foundNegative = [];
        words.forEach(word => {
            if (positiveWords.includes(word)) {
                positiveScore++;
                foundPositive.push(word);
            }
            if (negativeWords.includes(word)) {
                negativeScore++;
                foundNegative.push(word);
            }
        });
        return {
            score: positiveScore - negativeScore,
            foundPositive: foundPositive,
            foundNegative: foundNegative
        };
    }

    /**
     * Displays the sentiment analysis results in the UI.
     * @param {string} originalSentence - The original user input.
     * @param {object} analysis - The result object from analyzeSentiment.
     */
    function updateSentimentUI(originalSentence, analysis) {
        const words = originalSentence.split(/\s+/);
        const highlightedHTML = words.map(word => {
            const cleanWord = word.toLowerCase().replace(/[^\w\s]/g, '');
            if (analysis.foundPositive.includes(cleanWord)) {
                return `<span class="positive-word">${word}</span>`;
            }
            if (analysis.foundNegative.includes(cleanWord)) {
                return `<span class="negative-word">${word}</span>`;
            }
            return word;
        }).join(' ');
        highlightedSentence.innerHTML = highlightedHTML;
        sentimentScoreboard.innerHTML = `
            <p><strong>Positive Words Found:</strong> ${analysis.foundPositive.length} (${analysis.foundPositive.join(', ') || 'none'})</p>
            <p><strong>Negative Words Found:</strong> ${analysis.foundNegative.length} (${analysis.foundNegative.join(', ') || 'none'})</p>
            <hr>
            <p><strong>Final Score:</strong> ${analysis.score} (Positive - Negative)</p>
        `;
        if (analysis.score > 0) finalVibeEmoji.textContent = '😃 Positive';
        else if (analysis.score < 0) finalVibeEmoji.textContent = '😠 Negative';
        else finalVibeEmoji.textContent = '😐 Neutral';
        sentimentResults.classList.remove('hidden-section');
    }

    // --- Wire Up Sentiment Button ---
    if (analyzeSentimentButton) {
        analyzeSentimentButton.addEventListener('click', () => {
            const sentence = sentimentInput.value;
            if (sentence.trim() === "") {
                showMessage('Please type a sentence to analyze.', 'info');
                return;
            }
            const analysisResult = analyzeSentiment(sentence);
            updateSentimentUI(sentence, analysisResult);
        });
    }

    // --- Error Handling for unexpected input ---
    // Letters only, no spaces
    const containsInvalidChars = (str) => /[^a-zA-Z]/.test(str);

    // --- Feature 1: Mission Overlay Logic ---
    if (closeMissionButton) {
        closeMissionButton.addEventListener('click', () => {
            missionOverlay.classList.add('hidden-section');
        });
    }

    // --- Feature 2: Step 1 "Warm-up" Demo Logic with Similarity Threshold ---
    const referenceWords = [
    "accommodate",
    "algorithm",
    "analyse",
    "apple",
    "banana",
    "colour",
    "definitely",
    "government",
    "grape",
    "hello",
    "necessary",
    "orange",
    "receive",
    "separate",
    "transparent",
    "world",
    "friend",
    "beautiful",
    "library",
    "restaurant",
    "environment",
    "experience",
    "knowledge",
    "opportunity",
    "challenge",
    "success",
    "education",
    "science",
    "machine",
    "learning",
    "intelligence",
    "computer",
    "technology",
    "information",
    "communication",
    "language",
    "system",
    "process",
    "solution",
    "question",
    "answer",
    "development",
    "application",
    "performance",
    "analysis",
    "research",
    "project",
    "result",
    "method",
    "data",
    "model",
    "variable",
    "function",
    "structure",
    "pattern",
    "network",
    "resource",
    "service",
    "support",
    "activity",
    "management",
    "strategy",
    "planning",
    "evaluation",
    "feedback",
    "goal",
    "objective",
    "team",
    "member",
    "leader",
    "student",
    "teacher",
    "school",
    "university",
    "college",
    "classroom",
    "lesson",
    "subject",
    "topic",
    "test",
    "exam",
    "score",
    "grade",
    "address",
    "business",
    "calendar",
    "category",
    "change",
    "choice",
    "company",
    "contact",
    "country",
    "customer",
    "decision",
    "description",
    "dictionary",
    "direction",
    "document",
    "email",
    "employee",
    "energy",
    "error",
    "event",
    "example",
    "family",
    "feature",
    "field",
    "file",
    "group",
    "history",
    "holiday",
    "home",
    "hospital",
    "idea",
    "image",
    "industry",
    "interest",
    "item",
    "level",
    "list",
    "location",
    "manager",
    "market",
    "message",
    "minute",
    "month",
    "name",
    "number",
    "office",
    "order",
    "page",
    "parent",
    "password",
    "person",
    "phone",
    "place",
    "plan",
    "price",
    "problem",
    "product",
    "project",
    "property",
    "questionnaire",
    "record",
    "report",
    "result",
    "room",
    "schedule",
    "service",
    "shop",
    "site",
    "solution",
    "source",
    "status",
    "store",
    "street",
    "student",
    "system",
    "teacher",
    "team",
    "term",
    "text",
    "time",
    "title",
    "tool",
    "topic",
    "type",
    "user",
    "value",
    "week",
    "window",
    "word",
    "work",
    "year"
    ];
    if (warmupInput) {
        warmupInput.addEventListener('input', () => {
            const inputText = warmupInput.value.toLowerCase().trim();
            const MINIMUM_SIMILARITY_THRESHOLD = 40;

            if (containsInvalidChars(inputText)) {
                showMessage("Please use letters only!", 'error');
                warmupInput.classList.add('input-error');
                setTimeout(() => warmupInput.classList.remove('input-error'), 3000);
                return;
            }
            if (inputText.length === 0) {
                warmupResults.classList.add('hidden-section');
                return;
            }

            let bestMatch = { word: '', score: -1, explanation: '', distance: 0 };

            referenceWords.forEach(word => {
                const { distance, edits } = levenshteinWithEdits(inputText, word);
                const similarity = Math.round(calculateSimilarityPercentage(inputText, word, distance));
                if (similarity > bestMatch.score) {
                    bestMatch.score = similarity;
                    bestMatch.word = word;
                    bestMatch.distance = distance;
                    bestMatch.explanation = distance === 0 ? "Perfect match!" : `It took ${distance} edit(s): ${edits.join(', ')}.`;
                }
            });

            // 2. ADD THIS CHECK
            // Only show the result if the best match is good enough
            if (bestMatch.score >= MINIMUM_SIMILARITY_THRESHOLD) {
                warmupCompleted = true;
                warmupResults.classList.remove('hidden-section');
                warmupResults.classList.remove('results-glow');
                void warmupResults.offsetWidth; 
                warmupResults.classList.add('results-glow'); 

                bestMatchSpan.textContent = bestMatch.word;
                explanationSpan.textContent = bestMatch.explanation;
                similarityScoreSpan.textContent = `${bestMatch.score}%`;
                similarityScoreSpan.className = ''; 
                if (bestMatch.score >= 80) similarityScoreSpan.classList.add('high-similarity');
                else if (bestMatch.score >= 50) similarityScoreSpan.classList.add('medium-similarity');
                else similarityScoreSpan.classList.add('low-similarity');

                updateExplanationModal(inputText, bestMatch.word, bestMatch.distance);
            } else {
                // If no good match is found, hide the results box
                warmupResults.classList.add('hidden-section');
            }
        });
    }
    
    // --- Section Visibility Control & Analytics ---
    function showSection(sectionId) {
        if (missionOverlay) missionOverlay.classList.add('hidden-section');
        if (explanationModal) explanationModal.classList.add('hidden-section');

        if (currentModule && sectionId !== 'modules-section') {
            const duration = (Date.now() - moduleStartTime) / 1000; // in seconds
            // removed: no per-module writes
            currentModule = null; 
            moduleStartTime = null;
        }

        [homeContent, mainToolSection, modulesSection, aboutSection, quizSection, feedbackSection, missionCompleteSection].forEach(sec => {
            if(sec) {
                if (sec.id === sectionId) sec.classList.remove('hidden-section');
                else sec.classList.add('hidden-section');
            }
        });
    }

    // --- Navigation & Flow Logic ---
    homeLink.addEventListener('click', (e) => { e.preventDefault(); showSection('home-content'); });
    modulesLink.addEventListener('click', (e) => { e.preventDefault(); showSection('modules-section'); });
    aboutLink.addEventListener('click', (e) => { e.preventDefault(); showSection('about-section'); });
    if (unlockStep2Button) {
        unlockStep2Button.addEventListener('click', () => {
            if (preQuizFinalScore === null) {
                showMessage('Please complete the Pre-Quiz first!', 'info');
                return;
            }
            showSection('main-tool-section');
        });
    }


    // --- Word Comparison Tool (Step 2) Logic ---
    if(compareButton) {
        compareButton.addEventListener('click', () => {
            // Helper to apply error styling
            const applyError = (element) => {
                element.classList.add('input-error');
                setTimeout(() => element.classList.remove('input-error'), 3000);
            };

            // Reset previous errors
            word1Input.classList.remove('input-error');
            word2Input.classList.remove('input-error');

            const word1 = word1Input.value.trim().toLowerCase();
            const word2 = word2Input.value.trim().toLowerCase();

            // --- New, more specific validation ---
            if (!word1) {
                showMessage("Please enter a word in the first box.", 'info');
                applyError(word1Input);
                return;
            }
            if (containsInvalidChars(word1) || word1.includes(' ')) {
                showMessage("The first box must be a single word with letters only.", 'error');
                applyError(word1Input);
                return;
            }
            if (!word2) {
                showMessage("Please enter a word in the second box.", 'info');
                applyError(word2Input);
                return;
            }
            if (containsInvalidChars(word2) || word2.includes(' ')) {
                showMessage("The second box must be a single word with letters only.", 'error');
                applyError(word2Input);
                return;
            }
            // --- End of new validation ---
            if (step2StartTime === null) {
                step2StartTime = Date.now();
                lastActivity = Date.now();
            }
            totalComparisons++;
            const { distance, edits } = levenshteinWithEdits(word1, word2);
            const similarity = calculateSimilarityPercentage(word1, word2, distance);
            // removed: no per-comparison writes
            // ...existing code for UI update...
            const nudgeElement = document.getElementById('nudge-prompt');
            if (totalComparisons > 0 && nudgeElement) {
                nudgeElement.classList.remove('hidden-section');
            }
            if (step2ResultsBox) step2ResultsBox.classList.remove('hidden-section');
            if (resultsDisplay) resultsDisplay.textContent = `${similarity.toFixed(1)}%`;
        // Update fuzzy membership bar
        const fuzzyBar = document.getElementById('fuzzy-bar');
        if (fuzzyBar) {
            fuzzyBar.style.width = `${similarity}%`;
            // ARIA update for AT users
            document.getElementById('fuzzy-bar-container')?.setAttribute('aria-valuenow', similarity.toFixed(1));
            // Optionally, change color for low similarity
            if (similarity >= 70) {
                fuzzyBar.style.background = 'linear-gradient(90deg, #a259e6 0%, #f7b731 100%)';
            } else if (similarity >= 40) {
                fuzzyBar.style.background = 'linear-gradient(90deg, #f7b731 0%, #fd5c63 100%)';
            } else {
                fuzzyBar.style.background = 'linear-gradient(90deg, #fd5c63 0%, #e0e0e0 100%)';
            }
        }
            if (comparisonHistory) comparisonHistory.classList.remove('hidden-section');
            if (comparisonHistoryLog) {
                const historyEntry = document.createElement('p');
                historyEntry.style.borderBottom = '1px solid #ddd';
                historyEntry.style.paddingBottom = '5px';
                historyEntry.style.marginBottom = '5px';
                historyEntry.innerHTML = `len1: ${word1.length}, len2: ${word2.length}, distance: ${distance}, similarity: <strong>${similarity.toFixed(1)}%</strong>`;
                comparisonHistoryLog.prepend(historyEntry);
            }
            if (similarityExplanation) {
                if (distance === 0) {
                    similarityExplanation.textContent = "These words are a perfect match!";
                } else {
                    similarityExplanation.textContent = `Just like in Step 1, the computer found it takes ${distance} edit(s) to change one word into the other. That's why the similarity is ${similarity.toFixed(1)}%!`;
                }
            }
            updateExplanationModal(word1, word2, distance);
        });
    }

    if(resetButton) {
        resetButton.addEventListener('click', () => {
            word1Input.value = '';
            word2Input.value = '';
            resultsDisplay.textContent = '-- %';
            similarityExplanation.textContent = '';
            step2ResultsBox.classList.add('hidden-section');
            comparisonHistoryLog.innerHTML = '';
            comparisonHistory.classList.add('hidden-section');
            showEditsLink.style.display = 'none';
            editsExplanation.classList.add('hidden-section');
        });
    }

    // --- Explanation Modal Logic ---
    function updateExplanationModal(word1, word2, distance) {
        const maxLength = Math.max(word1.length, word2.length);
        const similarity = calculateSimilarityPercentage(word1, word2, distance).toFixed(1);
        modalExampleDiv.innerHTML = `
            <p>For example, to change <strong>"${word1}"</strong> to <strong>"${word2}"</strong>:</p>
            <ul>
                <li>The longest word has ${maxLength} letters.</li>
                <li>It takes ${distance} mistake(s).</li>
                <li>So, the math is: (1 - (${distance} / ${maxLength})) * 100 = <strong>${similarity}%</strong>!</li>
            </ul>
        `;
    }

    explanationLinks.forEach(link => {
        link.addEventListener('click', (e) => {
            e.preventDefault();
            reasoningPanelOpens++; // New: Track this interaction
            explanationModal.classList.remove('hidden-section');
            console.log(`Reasoning panel opened ${reasoningPanelOpens} times.`);
        });
    });

    closeModalButton.addEventListener('click', () => {
        explanationModal.classList.add('hidden-section');
    });

    explanationModal.addEventListener('click', (e) => {
        if (e.target === explanationModal) {
            explanationModal.classList.add('hidden-section');
        }
    });


    // --- Quiz Logic ---
    const quizQuestions = [
        {
            question: "What does “fuzzy logic” allow?",
            options: [
                "Only true/false",
                "Degrees in between",
                "Random guesses",
                "None"
            ],
            correctAnswer: "Degrees in between",
            explanation: "Correct! Unlike strict true/false logic, fuzzy logic is great at handling 'in-between' ideas, just like how humans reason."
        },
        {
            question: "The word “aple” vs “apple”: how many edits are needed?",
            options: [
                "0",
                "1",
                "2",
                "3"
            ],
            correctAnswer: "1",
            explanation: "Exactly! Just one edit-inserting the letter 'p'-is needed. This is what the Levenshtein distance measures."
        },
        {
            question: "If similarity = 80%, what does it mean?",
            options: [
                "Words are completely different",
                "Mostly the same",
                "Error",
                "Can’t be measured"
            ],
            correctAnswer: "Mostly the same",   
            explanation: "That's right! An 80% similarity score means the words are very close but not a perfect match, requiring only a small number of edits."
        },
        {
            question: "Which best explains “edit path”?",
            options: [
                "Story of a word",
                "Step changes to transform one word",
                "Dictionary order",
                "Keyboard layout"
            ],
            correctAnswer: "Step changes to transform one word",
            explanation: "Perfect! The edit path shows you the exact insertions, deletions, or substitutions the computer used to get from the start word to the target word."
        },
        {
            question: "Why show steps instead of only the final score?",
            options: [
                "To confuse",
                "To waste time",
                "To make reasoning visible",
                "To change the score"
            ],
            correctAnswer: "To make reasoning visible",
            explanation: "You've got it! Showing the steps makes the AI's reasoning transparent, helping you understand *how* it arrived at the answer."
        }
    ];
    let currentQuestionIndex = 0;
    let currentQuizScore = 0;
    let quizActive = false;
    let currentQuizType = 'pre';

    function startQuiz(type) {
        currentQuizType = type;
        currentQuestionIndex = 0;
        currentQuizScore = 0;
        showSection('quiz-section');
        quizContainer.classList.remove('hidden-section');
        quizResultsComparison.classList.add('hidden-section');
        displayQuestion();
    }

    function displayQuestion() {
        quizFeedback.textContent = '';
        answerOptionsDiv.innerHTML = '';
        answeredCurrentQuestion = false;
        const q = quizQuestions[currentQuestionIndex];
        questionText.textContent = `Question ${currentQuestionIndex + 1}: ${q.question}`;
        q.options.forEach(option => {
            const optionDiv = document.createElement('div');
            optionDiv.className = 'quiz-option';
            optionDiv.textContent = option;
            optionDiv.addEventListener('click', () => selectAnswer(option, q.correctAnswer, q.explanation, optionDiv));
            answerOptionsDiv.appendChild(optionDiv);
        });
        quizActive = true;
    }

    function selectAnswer(selectedOption, correctAnswer, explanation, clickedElement) {
        if (!quizActive) return;
        quizActive = false;
        answeredCurrentQuestion = true;
        let isCorrect = (selectedOption === correctAnswer);
        clickedElement.classList.remove('anim-shake', 'anim-bounce-in');

        Array.from(answerOptionsDiv.children).forEach(opt => { opt.style.pointerEvents = 'none'; });
        if (isCorrect) {
            currentQuizScore++;
            quizFeedback.textContent = 'Correct! ' + explanation;
            quizFeedback.className = 'quiz-feedback correct-text';
            clickedElement.classList.add('correct');
            void clickedElement.offsetWidth; 
            clickedElement.classList.add('anim-bounce-in');
        } else {
            quizFeedback.textContent = 'Incorrect. ' + explanation;
            quizFeedback.className = 'quiz-feedback incorrect-text';
            clickedElement.classList.add('incorrect');
            void clickedElement.offsetWidth;
            clickedElement.classList.add('anim-shake');
            Array.from(answerOptionsDiv.children).forEach(opt => { if (opt.textContent === correctAnswer) opt.classList.add('correct'); });
        }
    }

    function showQuizResults() {
        quizContainer.classList.add('hidden-section');
        if (currentQuizType === 'pre') {
        preQuizFinalScore = currentQuizScore;
        // 1. Keep the user on the home section
        showSection('home-content'); 

        // 2. Show a guiding message
        showMessage(`Pre-Quiz complete! You can now proceed to the main tool.`, 'success');

    } else {
            postQuizFinalScore = currentQuizScore;
            quizResultsComparison.classList.remove('hidden-section');
            if (preQuizFinalScore !== null) {
                preScoreDisplay.textContent = `Your Pre-Quiz Score: ${preQuizFinalScore} out of ${quizQuestions.length}`;
                const gain = postQuizFinalScore - preQuizFinalScore;
                if (gain > 0) learningGainDisplay.textContent = `Great! You learned ${gain} more points!`;
                else learningGainDisplay.textContent = `Your score stayed the same. Good job!`;
            }
            postScoreDisplay.textContent = `Your Post-Quiz Score: ${postQuizFinalScore} out of ${quizQuestions.length}`;
            showSection('quiz-section'); 
        }
    }

    if (startPreQuizButton) {
        startPreQuizButton.addEventListener('click', () => {
            if (!warmupCompleted) {
                showMessage("Try the warm-up demo first! Type a word like 'aple' above to see a match.", 'info');
                return;
            }
            startQuiz('pre');
        });
    }
    if (continueToPostQuizButton) {
        continueToPostQuizButton.addEventListener('click', () => {
            if (totalComparisons < 3) {
                showMessage(`Try comparing at least 3 word pairs first! (${totalComparisons}/3 done)`, 'info');
                return;
            }
            startQuiz('post');
        });
    }
    if (nextQuestionButton) {
        nextQuestionButton.addEventListener('click', () => {
            if (!answeredCurrentQuestion) {
                showMessage('Please select an answer before continuing.', 'info');
                return;
            }
            currentQuestionIndex++;
            if (currentQuestionIndex < quizQuestions.length) displayQuestion();
            else showQuizResults();
        });
    }
    if (showMissionCompleteButton) showMissionCompleteButton.addEventListener('click', () => showSection('mission-complete-section'));
    if (proceedToFeedbackButton) proceedToFeedbackButton.addEventListener('click', () => showSection('feedback-section'));
    //   Retake quiz button logic
    if (retakeQuizButton) {
        retakeQuizButton.addEventListener('click', () => {
            // Retake the post-quiz
            startQuiz('post');
        });
    }

    if(showEditsLink) {
    showEditsLink.addEventListener('click', (e) => {
        e.preventDefault();
        editsExplanation.classList.toggle('hidden-section');
    });
   }
    
    // --- Module Logic ---
    const moduleData = {
       1: { 
            title: "What is Fuzzy Logic?", 
            content: "Think of a light switch: it's either ON or OFF. That's normal logic. Now, think of a dimmer switch: it can be a little bit bright, medium bright, or super bright. That's Fuzzy Logic! It allows computers to work with in-between values." 
        },
        2: { 
            title: "Fuzzy Sets & Membership", 
            content: "In regular math, you're either in a group or not. A fuzzy set lets something belong partially. For example, a person might be 80% 'tall' and 20% 'not tall'. This is the degree of membership." 
        },
        3: { 
            title: "The Fuzzy Thinking Process", 
            content: "A fuzzy logic system thinks in three simple steps. Imagine telling a robot to water a plant: 1. Fuzzification (Translate to Fuzzy Ideas): The robot's sensor reads the soil moisture as '12% dry' and translates it to a fuzzy idea, like 'partly dry.' 2. Inference Engine (Use Rules): The robot's 'brain' uses a rule like 'IF the soil is dry, THEN water a little.' 3. Defuzzification (Translate to Action): The robot translates its fuzzy decision ('water a little') back into a clear action, like 'turn on the water for 2 seconds.'" 
        },
        4: { 
            title: "How Computers Compare Words (Like in Step 1)", 
            content: "When you typed a word in the warm-up, the computer compared it to a dictionary to find the 'closest' match. It does this by counting the number of small 'edits' (like adding, removing, or changing a letter) needed to turn one word into the other. This is the secret behind autocorrect!" 
        },
        5: { 
            title: "What is a 'Similarity Score'? (Like in Step 2)", 
            content: "The percentage score you see is a measure of how similar two words are. A score of 100% means they are a perfect match. A lower score means more 'edits' were needed to make them match. This score helps the computer decide if your typo is close enough to a real word." 
        },
        6: { 
            title: "Why This 'Fuzzy' Thinking Matters", 
            content: "This ability to understand things that are 'close but not perfect' is called Fuzzy Logic. It's what allows computers to understand human language, which is often messy and full of typos. It powers search engines, voice assistants, and many other smart technologies you use every day." 
        }
    };

    moduleLinks.forEach(link => {
        link.addEventListener('click', (e) => {
            e.preventDefault();
            const moduleNum = e.target.dataset.module;
            const data = moduleData[moduleNum];
            moduleContentArea.innerHTML = `<h4>${data.title}</h4><p>${data.content}</p>`;

            moduleStartTime = Date.now();
            currentModule = moduleNum;
        });
    });

    // --- Analytics Logic ---
    // removed: single derived-only write on final submit

// --- Feedback Logic ---
// ...existing code...
});
