const mongoose = require('mongoose');
const Schema = mongoose.Schema;

const submissionSchema = new Schema({
  userId: {
    type: Schema.Types.ObjectId,
    ref: 'User',       // matches mongoose.model('User', ...) — unchanged
    required: true
  },
  problemId: {
    type: Schema.Types.ObjectId,
    ref: 'problem',     // <-- FIXED: was 'Problem', now matches mongoose.model('problem', ...)
    required: true
  },
  code: {
    type: String,
    required: true
  },
  language: {
    type: String,
    required: true,
    enum: ['javascript', 'c++', 'java','python']
  },
  status: {
    type: String,
    enum: ['pending', 'accepted', 'wrong', 'error'],
    default: 'pending'
  },
  runtime: {
    type: Number,  // milliseconds
    default: 0
  },
  memory: {
    type: Number,  // kB
    default: 0
  },
  errorMessage: {
    type: String,
    default: ''
  },
  testCasesPassed: {
    type: Number,
    default: 0
  },
  testCasesTotal: {
    type: Number,
    default: 0
  },
}, {
  timestamps: true
});

submissionSchema.index({ userId: 1, createdAt: -1 });
submissionSchema.index({ userId: 1, status: 1, createdAt: -1 });
submissionSchema.index({ userId: 1, problemId: 1, status: 1, createdAt: -1 });

const Submission = mongoose.model('submission', submissionSchema);

module.exports = Submission;