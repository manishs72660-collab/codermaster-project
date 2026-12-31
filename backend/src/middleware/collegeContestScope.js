const hasCollegeAccess = (user, contest) => {
  if (!contest) {
    return false;
  }

  if (user?.role === "Admin" || !contest.collegeId) {
    return true;
  }

  const userCollegeId = user?.collegeId?._id || user?.collegeId;
  return Boolean(userCollegeId && String(userCollegeId) === String(contest.collegeId));
};

const collegeContestScope = (req, res, next) => {
  const contest = req.contest || req.mcqContest;
  if (!contest) {
    return res.status(500).json({ message: "Contest scope was not loaded" });
  }

  if (!hasCollegeAccess(req.result, contest)) {
    return res.status(403).json({ message: "You can only access contests for your college" });
  }

  next();
};

module.exports = collegeContestScope;
module.exports.hasCollegeAccess = hasCollegeAccess;
