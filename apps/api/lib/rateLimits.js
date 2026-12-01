const { rateLimit, ipKeyGenerator } = require('express-rate-limit');

/**
 * Request limits, so one script cannot keep the compiler busy for a whole school or try passwords
 * without slowing down. A classroom often shares one internet address, so the sign-in limit is per
 * address but generous, and the compile limit counts each signed-in learner separately.
 */

function limitReached(message, code) {
  return (req, res) => {
    res.status(429).json({ success: false, error: message, code, requestId: req.requestId || null });
  };
}

/** Sign-in and account creation: 100 tries per address every 15 minutes (a class of 30 signing in at once fits). */
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 100,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: limitReached('Too many sign-in attempts from this network. Wait a few minutes and try again.', 'AUTH_RATE_LIMITED'),
});

/** Compiling: 30 compiles a minute per learner (a Verify every two seconds), per address when signed out. */
const compileLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 30,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  keyGenerator: (req) => (req.user?.id ? `user:${req.user.id}` : ipKeyGenerator(req.ip)),
  handler: limitReached('Too many compiles in a minute. Wait a moment, then try again.', 'COMPILE_RATE_LIMITED'),
});

module.exports = { authLimiter, compileLimiter };
