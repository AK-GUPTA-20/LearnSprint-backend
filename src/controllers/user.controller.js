const catchAsyncError = require("../middlewares/catchAsyncError");
const { ErrorHandler } = require("../middlewares/error");
const User = require("../models/user.model");
const { generateQuizQuestions } = require("../utils/gemini");

// ─── PROFILE ────────────────────────────────────────────────────────────────

// GET /api/v1/profile
const getProfile = catchAsyncError(async (req, res, next) => {
  const user = await User.findById(req.user._id)
    .select("profile")
    .populate("profile.targetSkillId", "skillName category");

  res.status(200).json({
    success: true,
    profile: user.profile,
  });
});

// PATCH /api/v1/profile
const updateProfile = catchAsyncError(async (req, res, next) => {
  const { fullName, timezone, targetSkillId, themePref } = req.body;

  const updateFields = {};
  if (fullName)      updateFields["profile.fullName"]      = fullName;
  if (timezone)      updateFields["profile.timezone"]      = timezone;
  if (targetSkillId) updateFields["profile.targetSkillId"] = targetSkillId;
  if (themePref)     updateFields["profile.themePref"]     = themePref;

  const user = await User.findByIdAndUpdate(
    req.user._id,
    { $set: updateFields },
    { new: true, runValidators: true }
  ).select("profile");

  res.status(200).json({
    success: true,
    message: "Profile updated.",
    profile: user.profile,
  });
});

// ─── STUDY PLANS ────────────────────────────────────────────────────────────

// GET /api/v1/study-plans/active
const getActiveStudyPlan = catchAsyncError(async (req, res, next) => {
  const user = await User.findById(req.user._id).select("studyPlans");

  const activePlan = user.studyPlans.find((p) => p.status === "active");
  if (!activePlan) {
    return next(new ErrorHandler("No active study plan found.", 404));
  }

  res.status(200).json({
    success: true,
    planId: activePlan._id,
    skillId: activePlan.skillId,
    status: activePlan.status,
    durationDays: activePlan.durationDays,
    dailyHours: activePlan.dailyHours,
    startDate: activePlan.startDate,
    endDate: activePlan.endDate,
    modules: activePlan.modules,
  });
});

// ─── REMINDERS ──────────────────────────────────────────────────────────────

// POST /api/v1/reminders
const createReminder = catchAsyncError(async (req, res, next) => {
  const { title, scheduledAt } = req.body;

  const user = await User.findByIdAndUpdate(
    req.user._id,
    {
      $push: {
        reminders: { title, scheduledAt: new Date(scheduledAt), status: "pending" },
      },
    },
    { new: true, runValidators: true }
  ).select("reminders");

  const created = user.reminders[user.reminders.length - 1];

  res.status(201).json({
    success: true,
    reminderId: created._id,
    title: created.title,
    scheduledAt: created.scheduledAt,
    status: created.status,
  });
});

// GET /api/v1/reminders
const getReminders = catchAsyncError(async (req, res, next) => {
  const { status } = req.query;

  const user = await User.findById(req.user._id).select("reminders");

  const reminders = status
    ? user.reminders.filter((r) => r.status === status)
    : user.reminders;

  res.status(200).json({
    success: true,
    reminders: reminders.map((r) => ({
      reminderId: r._id,
      title: r.title,
      scheduledAt: r.scheduledAt,
      status: r.status,
      snoozeUntil: r.snoozeUntil || null,
    })),
  });
});

// POST /api/v1/reminders/:id/complete
const completeReminder = catchAsyncError(async (req, res, next) => {
  const { id } = req.params;

  const user = await User.findById(req.user._id).select("reminders");

  const reminder = user.reminders.id(id);
  if (!reminder) {
    return next(new ErrorHandler("Reminder not found.", 404));
  }

  reminder.status = "completed";
  await user.save();

  res.status(200).json({ success: true, message: "Reminder marked as completed." });
});

// ─── ASSESSMENTS ────────────────────────────────────────────────────────────

// POST /api/v1/assessments/submit
// Body: { quizId, answers: [{ questionId, selectedAnswer }] }
const submitAssessment = catchAsyncError(async (req, res, next) => {
  const { quizId, answers } = req.body;

  const TOTAL_QUESTIONS = 10;

  // Enforce exactly 10 answers
  if (answers.length !== TOTAL_QUESTIONS) {
    return next(
      new ErrorHandler(`You must submit exactly ${TOTAL_QUESTIONS} answers. Received ${answers.length}.`, 400)
    );
  }

  // Load user and find the quiz session
  const user = await User.findById(req.user._id).select("quizHistory assessmentHistory");

  const session = user.quizHistory.id(quizId);
  if (!session) {
    return next(new ErrorHandler("Quiz session not found. Please generate a quiz first.", 404));
  }

  if (session.isSubmitted) {
    return next(new ErrorHandler("This quiz has already been submitted.", 400));
  }

  // Build answer key from stored questions: { questionId -> correctAnswer }
  const answerKey = {};
  for (const q of session.questions) {
    answerKey[q.id] = { correctAnswer: q.correctAnswer, explanation: q.explanation };
  }

  // Score each submitted answer
  let correctCount = 0;
  const breakdown = answers.map((a) => {
    const stored   = answerKey[a.questionId];
    const isCorrect = stored !== undefined && a.selectedAnswer === stored.correctAnswer;
    if (isCorrect) correctCount++;
    return {
      questionId:     a.questionId,
      selectedAnswer: a.selectedAnswer,
      correctAnswer:  stored?.correctAnswer || null,
      explanation:    stored?.explanation   || null,
      isCorrect,
    };
  });

  const wrongCount   = TOTAL_QUESTIONS - correctCount;
  const percentage   = parseFloat(((correctCount / TOTAL_QUESTIONS) * 100).toFixed(2));
  const score        = correctCount; // out of 10

  let classification = "beginner";
  if (score >= 7)      classification = "advanced";
  else if (score >= 4) classification = "intermediate";

  // Mark quiz session as submitted
  session.isSubmitted = true;

  // Save assessment result
  user.assessmentHistory.push({
    quizId:         session._id,
    topic:          session.topic,
    totalQuestions: TOTAL_QUESTIONS,
    correctAnswers: correctCount,
    wrongAnswers:   wrongCount,
    score,
    percentage,
    classification,
  });

  await user.save();

  res.status(200).json({
    success: true,
    topic: session.topic,
    result: {
      score:          `${score} / ${TOTAL_QUESTIONS}`,
      correctAnswers: correctCount,
      wrongAnswers:   wrongCount,
      totalQuestions: TOTAL_QUESTIONS,
      percentage:     `${percentage}%`,
      classification,
    },
    breakdown,
  });
});

// ─── FEEDBACK ───────────────────────────────────────────────────────────────

// POST /api/v1/feedback
const submitFeedback = catchAsyncError(async (req, res, next) => {
  const { message } = req.body;

  await User.findByIdAndUpdate(req.user._id, {
    $push: { feedbackSubmitted: { message } },
  });

  res.status(201).json({ success: true, message: "Feedback submitted successfully." });
});

module.exports = {
  getProfile,
  updateProfile,
  getActiveStudyPlan,
  createReminder,
  getReminders,
  completeReminder,
  submitAssessment,
  submitFeedback,
};