require('dotenv').config();

const crypto = require('crypto');
const cors = require('cors');
const express = require('express');
const {pool} = require('./db');

const app = express();
const port = Number(process.env.PORT || 3800);
const tokenTtlHours = Number(process.env.TOKEN_TTL_HOURS || 24);
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

app.use(cors());
app.use(express.json());

function createRateLimiter({windowMs, max, keyGenerator}) {
  const store = new Map();

  return function rateLimiter(req, res, next) {
    const now = Date.now();
    const key = keyGenerator(req);
    const record = store.get(key);

    if (!record || record.resetAt <= now) {
      store.set(key, {
        count: 1,
        resetAt: now + windowMs,
      });
      return next();
    }

    if (record.count >= max) {
      const retryAfterSec = Math.max(1, Math.ceil((record.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      return res.status(429).json({
        error: 'Too many requests. Please try again later.',
      });
    }

    record.count += 1;
    store.set(key, record);
    return next();
  };
}

const registerLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 10,
  keyGenerator: req =>
    `register:${req.ip}:${String(req.body?.email || '').trim().toLowerCase()}`,
});

const loginLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 20,
  keyGenerator: req =>
    `login:${req.ip}:${String(req.body?.email || '').trim().toLowerCase()}`,
});

const userWriteLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  max: 60,
  keyGenerator: req => `users-write:${req.ip}`,
});

function normalizeEmail(email) {
  return String(email || '').trim().toLowerCase();
}

function normalizeName(name) {
  return String(name || '').trim();
}

function validateRegisterInput({name, email, password}) {
  const normalizedName = normalizeName(name);
  const normalizedEmail = normalizeEmail(email);
  const normalizedPassword = String(password || '');

  if (!normalizedName || !normalizedEmail || !normalizedPassword) {
    return {error: 'name, email and password are required'};
  }

  if (normalizedName.length < 2 || normalizedName.length > 80) {
    return {error: 'name must be between 2 and 80 characters'};
  }

  if (!EMAIL_REGEX.test(normalizedEmail)) {
    return {error: 'email format is invalid'};
  }

  if (normalizedPassword.length < 8 || normalizedPassword.length > 128) {
    return {error: 'password must be between 8 and 128 characters'};
  }

  return {
    value: {
      name: normalizedName,
      email: normalizedEmail,
      password: normalizedPassword,
    },
  };
}

function validateLoginInput({email, password}) {
  const normalizedEmail = normalizeEmail(email);
  const normalizedPassword = String(password || '');

  if (!normalizedEmail || !normalizedPassword) {
    return {error: 'email and password are required'};
  }

  if (!EMAIL_REGEX.test(normalizedEmail)) {
    return {error: 'email format is invalid'};
  }

  return {
    value: {
      email: normalizedEmail,
      password: normalizedPassword,
    },
  };
}

function validateUserUpdateInput({name, email}) {
  const normalizedName = normalizeName(name);
  const normalizedEmail = normalizeEmail(email);

  if (!normalizedName || !normalizedEmail) {
    return {error: 'name and email are required'};
  }

  if (normalizedName.length < 2 || normalizedName.length > 80) {
    return {error: 'name must be between 2 and 80 characters'};
  }

  if (!EMAIL_REGEX.test(normalizedEmail)) {
    return {error: 'email format is invalid'};
  }

  return {
    value: {
      name: normalizedName,
      email: normalizedEmail,
    },
  };
}

function canManageUser(authUser, targetUserId) {
  return authUser.role === 'admin' || authUser.id === targetUserId;
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password, encodedHash) {
  if (!encodedHash || !encodedHash.includes(':')) {
    return false;
  }

  const [salt, storedHash] = encodedHash.split(':');
  const calculatedHash = crypto.scryptSync(password, salt, 64).toString('hex');
  const storedBuffer = Buffer.from(storedHash, 'hex');
  const calculatedBuffer = Buffer.from(calculatedHash, 'hex');

  if (storedBuffer.length !== calculatedBuffer.length) {
    return false;
  }

  return crypto.timingSafeEqual(storedBuffer, calculatedBuffer);
}

async function issueToken(userId) {
  const token = crypto.randomBytes(48).toString('hex');
  const expiresAt = new Date(Date.now() + tokenTtlHours * 60 * 60 * 1000);

  await pool.query(
    'INSERT INTO auth_tokens (token, user_id, expires_at) VALUES ($1, $2, $3)',
    [token, userId, expiresAt],
  );

  return {token, expiresAt};
}

async function authenticateToken(req, res, next) {
  const authorization = req.headers.authorization || '';

  if (!authorization.startsWith('Bearer ')) {
    return res.status(401).json({error: 'Missing bearer token'});
  }

  const token = authorization.slice('Bearer '.length).trim();

  if (!token) {
    return res.status(401).json({error: 'Missing bearer token'});
  }

  try {
    await pool.query('DELETE FROM auth_tokens WHERE expires_at <= NOW()');

    const result = await pool.query(
      `
      SELECT u.id, u.name, u.email, u.role, t.token, t.expires_at
      FROM auth_tokens t
      JOIN users u ON u.id = t.user_id
      WHERE t.token = $1 AND t.expires_at > NOW()
      `,
      [token],
    );

    if (result.rowCount === 0) {
      return res.status(401).json({error: 'Invalid or expired token'});
    }

    req.auth = {
      token,
      user: result.rows[0],
    };

    return next();
  } catch (error) {
    return res.status(500).json({error: error.message});
  }
}

app.get('/api/health', async (_req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({
      status: 'ok',
      message: 'Server and PostgreSQL connection are healthy',
      port,
    });
  } catch (error) {
    res.status(500).json({
      status: 'error',
      message: 'Database connection failed',
      error: error.message,
    });
  }
});

app.post('/api/auth/register', registerLimiter, async (req, res) => {
  const validation = validateRegisterInput(req.body || {});

  if (validation.error) {
    return res.status(400).json({error: validation.error});
  }

  try {
    const passwordHash = hashPassword(validation.value.password);
    const trialStartedAt = new Date();
    const trialExpiresAt = new Date(trialStartedAt.getTime() + 30 * 24 * 60 * 60 * 1000);
    const created = await pool.query(
      `
      INSERT INTO users (name, email, password_hash, role, plan, trial_started_at, trial_expires_at)
      VALUES ($1, $2, $3, 'user', 'trial', $4, $5)
      RETURNING id, name, email, role, plan, trial_started_at, trial_expires_at, created_at
      `,
      [validation.value.name, validation.value.email, passwordHash, trialStartedAt, trialExpiresAt],
    );

    const user = created.rows[0];
    const {token, expiresAt} = await issueToken(user.id);

    return res.status(201).json({
      user: {
        ...user,
        subscription_status: 'trial',
      },
      token,
      expiresAt,
    });
  } catch (error) {
    if (error.code === '23505') {
      return res.status(409).json({error: 'email already exists'});
    }
    return res.status(500).json({error: error.message});
  }
});

app.post('/api/auth/login', loginLimiter, async (req, res) => {
  const validation = validateLoginInput(req.body || {});

  if (validation.error) {
    return res.status(400).json({error: validation.error});
  }

  try {
    const result = await pool.query(
      `
      SELECT id, name, email, role, password_hash, plan, trial_started_at, trial_expires_at, created_at
      FROM users
      WHERE email = $1
      `,
      [validation.value.email],
    );

    if (result.rowCount === 0) {
      return res.status(401).json({error: 'Invalid credentials'});
    }

    const user = result.rows[0];

    if (!verifyPassword(validation.value.password, user.password_hash || '')) {
      return res.status(401).json({error: 'Invalid credentials'});
    }

    if (
      user.plan === 'trial' &&
      user.trial_expires_at &&
      new Date(user.trial_expires_at) < new Date()
    ) {
      return res.status(402).json({error: 'Trial expired. Please upgrade.'});
    }

    const {token, expiresAt} = await issueToken(user.id);

    return res.json({
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        plan: user.plan || 'trial',
        trial_started_at: user.trial_started_at || null,
        trial_expires_at: user.trial_expires_at || null,
        subscription_status: 'trial',
        created_at: user.created_at,
      },
      token,
      expiresAt,
    });
  } catch (error) {
    return res.status(500).json({error: error.message});
  }
});

app.get('/api/auth/me', authenticateToken, async (req, res) => {
  res.json({
    user: {
      id: req.auth.user.id,
      name: req.auth.user.name,
      email: req.auth.user.email,
      role: req.auth.user.role,
    },
  });
});

app.post('/api/auth/logout', authenticateToken, async (req, res) => {
  try {
    await pool.query('DELETE FROM auth_tokens WHERE token = $1', [req.auth.token]);
    return res.json({status: 'ok'});
  } catch (error) {
    return res.status(500).json({error: error.message});
  }
});

app.get('/api/users', authenticateToken, async (req, res) => {
  const page = Math.max(1, Number(req.query.page || 1));
  const pageSize = Math.min(50, Math.max(1, Number(req.query.pageSize || 10)));
  const search = String(req.query.search || '').trim();
  const offset = (page - 1) * pageSize;

  try {
    const scopeClause = req.auth.user.role === 'admin' ? '' : 'id = $1';
    const searchClause = search
      ? req.auth.user.role === 'admin'
        ? '(name ILIKE $1 OR email ILIKE $1)'
        : '(name ILIKE $2 OR email ILIKE $2)'
      : '';

    const whereClause = search
      ? `WHERE ${scopeClause ? `${scopeClause} AND ` : ''}${searchClause}`
      : scopeClause
        ? `WHERE ${scopeClause}`
        : '';

    let params = [];
    let countParams = [];
    let limitParam = '$1';
    let offsetParam = '$2';

    if (req.auth.user.role === 'admin') {
      if (search) {
        params = [`%${search}%`, pageSize, offset];
        countParams = [`%${search}%`];
        limitParam = '$2';
        offsetParam = '$3';
      } else {
        params = [pageSize, offset];
        countParams = [];
      }
    } else if (search) {
      params = [req.auth.user.id, `%${search}%`, pageSize, offset];
      countParams = [req.auth.user.id, `%${search}%`];
      limitParam = '$3';
      offsetParam = '$4';
    } else {
      params = [req.auth.user.id, pageSize, offset];
      countParams = [req.auth.user.id];
      limitParam = '$2';
      offsetParam = '$3';
    }

    const listQuery = `
      SELECT id, name, email, role, created_at, updated_at
      FROM users
      ${whereClause}
      ORDER BY id DESC
      LIMIT ${limitParam} OFFSET ${offsetParam}
    `;

    const countQuery = `
      SELECT COUNT(*)::int AS total
      FROM users
      ${whereClause}
    `;

    const [listResult, countResult] = await Promise.all([
      pool.query(listQuery, params),
      pool.query(countQuery, countParams),
    ]);

    const total = countResult.rows[0]?.total || 0;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));

    return res.json({
      items: listResult.rows,
      pagination: {
        total,
        page,
        pageSize,
        totalPages,
      },
    });
  } catch (error) {
    return res.status(500).json({error: error.message});
  }
});

app.put('/api/users/:id', authenticateToken, userWriteLimiter, async (req, res) => {
  const userId = Number(req.params.id);
  const validation = validateUserUpdateInput(req.body || {});

  if (!Number.isInteger(userId) || userId <= 0) {
    return res.status(400).json({error: 'Invalid user id'});
  }

  if (validation.error) {
    return res.status(400).json({error: validation.error});
  }

  if (!canManageUser(req.auth.user, userId)) {
    return res.status(403).json({error: 'Forbidden to update this user'});
  }

  try {
    const result = await pool.query(
      `
      UPDATE users
      SET name = $1, email = $2, updated_at = NOW()
      WHERE id = $3
      RETURNING id, name, email, role, created_at, updated_at
      `,
      [validation.value.name, validation.value.email, userId],
    );

    if (result.rowCount === 0) {
      return res.status(404).json({error: 'User not found'});
    }

    return res.json(result.rows[0]);
  } catch (error) {
    if (error.code === '23505') {
      return res.status(409).json({error: 'email already exists'});
    }
    return res.status(500).json({error: error.message});
  }
});

app.delete('/api/users/:id', authenticateToken, userWriteLimiter, async (req, res) => {
  const userId = Number(req.params.id);

  if (!Number.isInteger(userId) || userId <= 0) {
    return res.status(400).json({error: 'Invalid user id'});
  }

  if (!canManageUser(req.auth.user, userId)) {
    return res.status(403).json({error: 'Forbidden to delete this user'});
  }

  try {
    const result = await pool.query('DELETE FROM users WHERE id = $1 RETURNING id', [
      userId,
    ]);

    if (result.rowCount === 0) {
      return res.status(404).json({error: 'User not found'});
    }

    return res.json({status: 'ok', deletedId: userId});
  } catch (error) {
    return res.status(500).json({error: error.message});
  }
});

app.patch(
  '/api/users/:id/role',
  authenticateToken,
  userWriteLimiter,
  async (req, res) => {
    if (req.auth.user.role !== 'admin') {
      return res.status(403).json({error: 'Admin role required'});
    }

    const userId = Number(req.params.id);
    const role = String(req.body?.role || '').trim().toLowerCase();

    if (!Number.isInteger(userId) || userId <= 0) {
      return res.status(400).json({error: 'Invalid user id'});
    }

    if (!['admin', 'user'].includes(role)) {
      return res.status(400).json({error: 'role must be admin or user'});
    }

    try {
      const result = await pool.query(
        `
        UPDATE users
        SET role = $1, updated_at = NOW()
        WHERE id = $2
        RETURNING id, name, email, role, created_at, updated_at
        `,
        [role, userId],
      );

      if (result.rowCount === 0) {
        return res.status(404).json({error: 'User not found'});
      }

      return res.json(result.rows[0]);
    } catch (error) {
      return res.status(500).json({error: error.message});
    }
  },
);

app.listen(port, () => {
  console.log(`API server running on http://localhost:${port}`);
});
