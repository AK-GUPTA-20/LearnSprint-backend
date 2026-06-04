const { GoogleGenerativeAI } = require("@google/generative-ai");

const getGeminiModel = () => {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY is not configured in environment variables.");
  }
  const genAI = new GoogleGenerativeAI(apiKey);
  return genAI.getGenerativeModel({ model: "gemini-2.5-flash" });
};

/**
 * Generate MCQ questions for a given topic.
 * Returns 3 easy, 3 medium, 4 hard questions.
 * @param {string} topic - Any topic string
 * @returns {Promise<Array>} Array of question objects
 */
const generateQuizQuestions = async (topic) => {
  const model = getGeminiModel();

  const prompt = `
You are an expert quiz generator. Generate exactly 10 multiple-choice questions (MCQs) on the topic: "${topic}".

Distribution:
- 3 EASY questions
- 3 MEDIUM questions
- 4 HARD questions

Rules:
1. Each question must have exactly 4 options (A, B, C, D).
2. Only one option is correct.
3. Include a brief explanation for why the correct answer is right.
4. Questions should be clear, unambiguous, and educational.
5. Easy: fundamental concepts; Medium: applied knowledge; Hard: advanced/tricky scenarios.

Respond ONLY with a valid JSON array. No markdown, no code fences, no extra text.

Format:
[
  {
    "id": "q1",
    "question": "Question text here?",
    "difficulty": "easy",
    "options": ["Option A", "Option B", "Option C", "Option D"],
    "correctAnswer": "Option A",
    "explanation": "Brief explanation of why this is correct."
  }
]

Generate all 10 questions now:
`;

  const result = await model.generateContent(prompt);
  const responseText = result.response.text().trim();

  // Strip markdown code fences if Gemini wraps the JSON
  const cleaned = responseText
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  let questions;
  try {
    questions = JSON.parse(cleaned);
  } catch (err) {
    throw new Error(
      "Failed to parse Gemini response as JSON. Raw response: " + responseText
    );
  }

  if (!Array.isArray(questions) || questions.length === 0) {
    throw new Error("Gemini returned an empty or invalid question array.");
  }

  // Validate and normalize each question
  const validated = questions.map((q, idx) => {
    if (
      !q.question ||
      !Array.isArray(q.options) ||
      q.options.length !== 4 ||
      !q.correctAnswer ||
      !["easy", "medium", "hard"].includes(q.difficulty)
    ) {
      throw new Error(`Question at index ${idx} has invalid structure.`);
    }
    return {
      id: q.id || `q${idx + 1}`,
      question: String(q.question),
      difficulty: q.difficulty,
      options: q.options.map(String),
      correctAnswer: String(q.correctAnswer),
      explanation: q.explanation ? String(q.explanation) : "",
    };
  });

  return validated;
};

module.exports = { generateQuizQuestions };
