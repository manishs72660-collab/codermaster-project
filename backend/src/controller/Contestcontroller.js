const crypto = require('crypto');
const Contest = require('../models/Contest');
const ContestSubmission = require('../models/ContestSubmission');
const ContestRank = require('../models/Contestrank');
const Problem = require('../models/problemschema');

const { submissionQueue } = require('../queues/submissionQueue');
const { computeLeaderboard } = require('../services/leaderboard');
const { getCompilerId, normalizeLanguage } = require('../services/onlineCompiler');
const { hasCollegeAccess } = require('../middleware/collegeContestScope');

const generateJoinCode = () => {
    return crypto.randomBytes(4).toString('hex').toUpperCase().slice(0, 6);
};

const generateUniqueJoinCode = async () => {
    let code = generateJoinCode();
    let existing = await Contest.findOne({ joinCode: code });
    while (existing) {
        code = generateJoinCode();
        existing = await Contest.findOne({ joinCode: code });
    }
    return code;
};

// ==========================================
// ADMIN CONTROLLERS
// ==========================================

const createContest = async (req, res) => {
    try {
        const { title, description, startTime, endTime, problems, isPublic, collegeId } = req.body;

        if (!title || !description || !startTime || !endTime) {
            return res.status(400).json({ message: 'title, description, startTime, endTime are required' });
        }

        if (new Date(startTime) >= new Date(endTime)) {
            return res.status(400).json({ message: 'startTime must be before endTime' });
        }

        if (problems && problems.length > 0) {
            const found = await Problem.find({ _id: { $in: problems } }).select('_id');
            if (found.length !== problems.length) {
                return res.status(400).json({ message: 'One or more problem IDs are invalid' });
            }
        }

        const resolvedIsPublic = isPublic ?? true;
        let joinCode = null;
        if (resolvedIsPublic === false) {
            joinCode = await generateUniqueJoinCode();
        }

        const resolvedCollegeId =
            req.result.role === 'CollageAdmin' ? req.result.collegeId : (collegeId || null);

        const contest = await Contest.create({
            title,
            description,
            startTime,
            endTime,
            problems: problems || [],
            isPublic: resolvedIsPublic,
            joinCode,
            createdBy: req.result._id,
            collegeId: resolvedCollegeId,
        });

        res.status(201).json({ message: 'Contest created successfully', contest });
    } catch (err) {
        res.status(500).json({ message: 'Internal Server Error', error: err.message });
    }
};

const updateContest = async (req, res) => {
    try {
        const { title, description, startTime, endTime, problems, isPublic } = req.body;

        if (startTime && endTime && new Date(startTime) >= new Date(endTime)) {
            return res.status(400).json({ message: 'startTime must be before endTime' });
        }

        const existing = req.contest;
        if (!existing) {
            return res.status(404).json({ message: 'Contest not found' });
        }

        const update = { title, description, startTime, endTime, problems, isPublic };

        if (isPublic === false && !existing.joinCode) {
            update.joinCode = await generateUniqueJoinCode();
        } else if (isPublic === true) {
            update.joinCode = null;
        }

        const updated = await Contest.findByIdAndUpdate(
            req.params.id,
            update,
            { new: true, runValidators: true }
        );

        res.status(200).json({ message: 'Contest updated', contest: updated });
    } catch (err) {
        res.status(500).json({ message: 'Internal Server Error', error: err.message });
    }
};

const deleteContest = async (req, res) => {
    try {
        await Contest.findByIdAndDelete(req.params.id);
        res.status(200).json({ message: 'Contest deleted successfully' });
    } catch (err) {
        res.status(500).json({ message: 'Internal Server Error', error: err.message });
    }
};

// ==========================================
// PUBLIC CONTROLLERS
// ==========================================

const getAllContests = async (req, res) => {
    try {
        const now = new Date();
        const { role, collegeId } = req.result;

        const filter = {};
        if (role === 'Admin') {
            // sees everything
        } else if (role === 'CollageAdmin') {
            filter.$or = [{ collegeId: collegeId }, { collegeId: null }];
        } else {
            filter.$or = collegeId ? [{ collegeId }, { collegeId: null }] : [{ collegeId: null }];
        }

        const contests = await Contest.find(filter)
            .select('title description startTime endTime problems participants status isPublic createdBy collegeId')
            .populate('collegeId', 'Collage_name collegeCode')
            .sort({ startTime: 1 });

        const result = contests.map((c) => ({
            ...c.toObject(),
            computedStatus:
                now < c.startTime ? 'upcoming'
                : now <= c.endTime ? 'ongoing'
                : 'ended',
            totalProblems: c.problems.length,
            totalParticipants: c.participants.length,
            isOwner: String(c.createdBy) === String(req.result._id),
        }));

        res.status(200).json(result);
    } catch (err) {
        res.status(500).json({ message: 'Internal Server Error', error: err.message });
    }
};

const getContestById = async (req, res) => {
    try {
        const contest = await Contest.findById(req.params.id)
            .populate('createdBy', 'firstName lastName')
            .populate('collegeId', 'Collage_name collegeCode')
            .populate('problems', 'title difficulty');

        if (!contest) return res.status(404).json({ message: 'Contest not found' });
        const userId = req.result?._id?.toString();
        const isRegistered = contest.participants.some((p) => p.toString() === userId);
        const creatorId = contest.createdBy?._id?.toString() || contest.createdBy?.toString();
        const isCreator = creatorId === userId;
        if (!contest.isPublic && !isRegistered && !isCreator && req.result?.role !== 'Admin') {
            return res.status(403).json({ message: 'You are not allowed to view this private contest' });
        }

        const now = new Date();
        const computedStatus =
            now < contest.startTime ? 'upcoming'
            : now <= contest.endTime ? 'ongoing'
            : 'ended';

        let isDisqualified = false;
        let violationCount = 0;
        if (isRegistered && req.result?._id) {
            const rankEntry = await ContestRank.findOne({
                contestId: contest._id,
                userId: req.result._id,
            }).select('disqualified violationCount');
            isDisqualified = rankEntry?.disqualified || false;
            violationCount = rankEntry?.violationCount || 0;
        }

        const contestObj = contest.toObject();
        if (contestObj.isPublic === false && !isRegistered && !isCreator) {
            delete contestObj.joinCode;
        }

        res.status(200).json({
            ...contestObj,
            computedStatus,
            isRegistered,
            isDisqualified,
            violationCount,
            totalParticipants: contest.participants.length,
        });
    } catch (err) {
        res.status(500).json({ message: 'Internal Server Error', error: err.message });
    }
};

// ==========================================
// 🔥 STEP 1 UPDATED: ATOMIC REGISTRATION
// ==========================================
const registerForContest = async (req, res) => {
    try {
        const contest = req.contest;
        const userId = req.result._id;
        const now = new Date();

        if (contest.isPublic === false) {
            return res.status(403).json({
                message: 'This is a private contest. Please join using the invite code instead.',
            });
        }

        if (now > contest.endTime) {
            return res.status(400).json({ message: 'Contest has already ended. Cannot register.' });
        }

        // 🔥 ATOMIC UPDATE: Push ki jagah $addToSet use kiya (Zero Race Condition)
        const updatedContest = await Contest.findByIdAndUpdate(
            contest._id,
            { $addToSet: { participants: userId } },
            { new: true }
        );

        // Check karo ki user pehle se toh nahi tha
        if (updatedContest.participants.length === contest.participants.length) {
            return res.status(400).json({ message: 'You are already registered for this contest.' });
        }

        await ContestRank.findOneAndUpdate(
            { contestId: contest._id, userId },
            { contestId: contest._id, userId },
            { upsert: true, new: true, setDefaultsOnInsert: true }
        );

        res.status(200).json({ message: 'Successfully registered for the contest!' });
    } catch (err) {
        res.status(500).json({ message: 'Internal Server Error', error: err.message });
    }
};

// ==========================================
// 🔥 STEP 1 UPDATED: ATOMIC JOIN BY CODE
// ==========================================
const joinContestByCode = async (req, res) => {
    try {
        const { code } = req.body;
        const userId = req.result._id;

        if (!code || !code.trim()) {
            return res.status(400).json({ message: 'Join code is required' });
        }

        const contest = await Contest.findOne({ joinCode: code.trim().toUpperCase() });
        if (!contest) {
            return res.status(404).json({ message: 'Invalid join code' });
        }
        if (!hasCollegeAccess(req.result, contest)) {
            return res.status(403).json({ message: 'You can only join contests for your college' });
        }

        const now = new Date();
        if (now > contest.endTime) {
            return res.status(400).json({ message: 'Contest has already ended. Cannot join.' });
        }

        // 🔥 ATOMIC UPDATE: $addToSet duplicates ko allow nahi karta
        const updatedContest = await Contest.findByIdAndUpdate(
            contest._id,
            { $addToSet: { participants: userId } },
            { new: true }
        );

        if (updatedContest.participants.length === contest.participants.length) {
            return res.status(200).json({ message: 'Already joined', contestId: contest._id });
        }

        await ContestRank.findOneAndUpdate(
            { contestId: contest._id, userId },
            { contestId: contest._id, userId },
            { upsert: true, new: true, setDefaultsOnInsert: true }
        );

        res.status(200).json({ message: 'Joined private contest successfully!', contestId: contest._id });
    } catch (err) {
        res.status(500).json({ message: 'Internal Server Error', error: err.message });
    }
};

const getContestProblems = async (req, res) => {
    try {
        const contest = req.contest;
        const problems = await Problem.find({ _id: { $in: contest.problems } })
            .select('title difficulty tags visibleTestCases startCode');
        res.status(200).json({ problems, contestTitle: contest.title });
    } catch (err) {
        res.status(500).json({ message: 'Internal Server Error', error: err.message });
    }
};

const getContestProblem = async (req, res) => {
    try {
        const contest = req.contest;
        const { problemId } = req.params;

        const isInContest = contest.problems.some((p) => p.toString() === problemId);
        if (!isInContest) {
            return res.status(404).json({ message: 'Problem not found in this contest' });
        }

        const problem = await Problem.findById(problemId)
            .select('title description difficulty tags visibleTestCases startCode');

        if (!problem) return res.status(404).json({ message: 'Problem not found' });

        res.status(200).json(problem);
    } catch (err) {
        res.status(500).json({ message: 'Internal Server Error', error: err.message });
    }
};

const reportViolation = async (req, res) => {
    try {
        const contest = req.contest;
        const userId = req.result._id;
        const now = new Date();

        if (now < contest.startTime || now > contest.endTime) {
            return res.status(200).json({ tracked: false, message: 'Contest not active' });
        }

        let rankEntry = await ContestRank.findOne({ contestId: contest._id, userId });
        if (!rankEntry) {
            rankEntry = new ContestRank({ contestId: contest._id, userId });
        }

        if (rankEntry.disqualified) {
            return res.status(200).json({
                tracked: false,
                level: 'disqualified',
                disqualified: true,
                violationCount: rankEntry.violationCount,
                message: 'You are already disqualified from this contest.',
            });
        }

        rankEntry.violationCount += 1;

        let level = 'warning';
        let message = `Warning ${rankEntry.violationCount}/3: Leaving the contest tab is being tracked. Two more and you'll be disqualified.`;

        if (rankEntry.violationCount === 2) {
            level = 'strict_warning';
            message = 'Strict warning (2/3): One more tab switch or minimize and you will be disqualified from this contest.';
        } else if (rankEntry.violationCount >= 3) {
            level = 'disqualified';
            rankEntry.disqualified = true;
            rankEntry.disqualifiedAt = now;
            message = 'You have been disqualified from this contest for repeatedly leaving the tab.';
        }

        await rankEntry.save();

        if (rankEntry.disqualified) {
            const io = req.app.get('io');
            if (io) {
                const leaderboard = await computeLeaderboard(contest._id);
                io.to(`contest-${contest._id}`).emit('contest:leaderboard_update', leaderboard);
            }
        }

        res.status(200).json({
            tracked: true,
            level,
            violationCount: rankEntry.violationCount,
            disqualified: rankEntry.disqualified,
            message,
        });
    } catch (err) {
        res.status(500).json({ message: 'Internal Server Error', error: err.message });
    }
};

const contestSubmit = async (req, res) => {
    try {
        const userId = req.result._id;
        const { id: contestId, problemId } = req.params;
        const { code, language: rawLanguage } = req.body;

        if (!code || !rawLanguage) {
            return res.status(400).json({ message: 'code and language are required' });
        }

        const rankEntry = await ContestRank.findOne({ contestId, userId }).select('disqualified');
        if (rankEntry?.disqualified) {
            return res.status(403).json({
                message: 'You have been disqualified from this contest and can no longer submit.',
                disqualified: true,
            });
        }

        const language = normalizeLanguage(rawLanguage);
        try {
            getCompilerId(language);
        } catch {
            return res.status(400).json({ message: `Unsupported language: ${rawLanguage}` });
        }
        const contest = req.contest;
        const isInContest = contest.problems.some((p) => p.toString() === problemId);
        if (!isInContest) {
            return res.status(404).json({ message: 'Problem not found in this contest' });
        }

        const problem = await Problem.findById(problemId);
        if (!problem) return res.status(404).json({ message: 'Problem not found' });

        const driverEntry = problem.driverCode?.find(
            (d) => d.language.toLowerCase() === language.toLowerCase()
        );
        if (!driverEntry) {
            return res.status(400).json({ message: `No driver code found for language: ${language}` });
        }

        const submission = await ContestSubmission.create({
            userId,
            contestId,
            problemId,
            code,
            language,
            status: 'pending',
            testCasesTotal: problem.hiddenTestCases.length,
            submittedAt: new Date(),
        });

        try {
            await submissionQueue.add(
                'contest',
                { submissionId: submission._id, contestId, problemId, userId, code, language },
                { jobId: `contest-${submission._id}` }
            );
        } catch (err) {
            await ContestSubmission.updateOne({ _id: submission._id }, { status: 'error' });
            throw err;
        }

        res.status(202).json({ submissionId: submission._id, status: 'pending' });

    } catch (err) {
        res.status(500).json({ message: 'Internal Server Error', error: err.message });
    }
};

const getLeaderboard = async (req, res) => {
    try {
        const leaderboard = await computeLeaderboard(req.params.id);
        res.status(200).json(leaderboard);
    } catch (err) {
        res.status(500).json({ message: 'Internal Server Error', error: err.message });
    }
};

const getMySubmissions = async (req, res) => {
    try {
        const submissions = await ContestSubmission.find({
            contestId: req.params.id,
            userId: req.result._id,
        })
            .populate('problemId', 'title difficulty')
            .sort({ submittedAt: -1 });

        res.status(200).json(submissions);
    } catch (err) {
        res.status(500).json({ message: 'Internal Server Error', error: err.message });
    }
};

module.exports = {
    createContest,
    updateContest,
    deleteContest,
    getAllContests,
    getContestById,
    registerForContest,
    joinContestByCode,
    getContestProblems,
    getContestProblem,
    contestSubmit,
    getLeaderboard,
    getMySubmissions,
    reportViolation,
};