require('dotenv').config();
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const cors = require('cors');
const mysql = require('mysql2/promise');

const app = express();
const PORT = Number(process.env.PORT || 3000);
const ADMIN_USER = process.env.ADMIN_USER || 'admin';
const ADMIN_PASS = process.env.ADMIN_PASS || 'rtupasig2026';

const DB_CONFIG = {
  host: process.env.DB_HOST || 'localhost',
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'rtu_id_portal',
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0
};

const ALLOWED_STATUSES = ['QUEUING', 'PROCESSING', 'READY TO CLAIM'];
const ALLOWED_COLLEGES = ['ICS', 'CBEA', 'CENG', 'CED', 'IA', 'CAS'];

app.use(cors());
app.use(express.json({ limit: '12mb' }));
app.use(express.static(path.join(__dirname, 'public')));

let pool;

async function initDb() {
  const bootstrapConn = await mysql.createConnection({
    host: DB_CONFIG.host,
    port: DB_CONFIG.port,
    user: DB_CONFIG.user,
    password: DB_CONFIG.password
  });
  await bootstrapConn.execute(
    `CREATE DATABASE IF NOT EXISTS \`${DB_CONFIG.database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;`
  );
  await bootstrapConn.end();

  pool = mysql.createPool(DB_CONFIG);

  await pool.execute(`
    CREATE TABLE IF NOT EXISTS users (
      sn VARCHAR(20) PRIMARY KEY,
      name VARCHAR(100) NOT NULL,
      salt VARCHAR(64) NOT NULL,
      pw_hash VARCHAR(256) NOT NULL,
      created_at BIGINT NOT NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
  `);

  await pool.execute(`
    CREATE TABLE IF NOT EXISTS applications (
      id INT AUTO_INCREMENT PRIMARY KEY,
      sn VARCHAR(20) NOT NULL UNIQUE,
      name VARCHAR(100) NOT NULL,
      college VARCHAR(20) NOT NULL,
      block VARCHAR(40) NOT NULL,
      transferee VARCHAR(30) NOT NULL,
      photo LONGTEXT NOT NULL,
      signature LONGTEXT NOT NULL,
      g_name VARCHAR(100) NOT NULL,
      g_relation VARCHAR(40) NOT NULL,
      g_contact VARCHAR(25) NOT NULL,
      g_address VARCHAR(255) NOT NULL,
      status VARCHAR(20) NOT NULL DEFAULT 'PROCESSING',
      submitted_at BIGINT NOT NULL,
      updated_at BIGINT NOT NULL,
      CONSTRAINT fk_app_user FOREIGN KEY (sn) REFERENCES users(sn) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
  `);

  await pool.execute(`
    CREATE TABLE IF NOT EXISTS schedule_items (
      id INT AUTO_INCREMENT PRIMARY KEY,
      subject VARCHAR(150) NOT NULL,
      time_slot VARCHAR(100) NOT NULL,
      created_at BIGINT NOT NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
  `);

  await pool.execute(`
    CREATE TABLE IF NOT EXISTS sessions (
      token VARCHAR(64) PRIMARY KEY,
      role VARCHAR(16) NOT NULL,
      subject_id VARCHAR(64) NOT NULL,
      expires_at BIGINT NOT NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
  `);
}

function hashPassword(password, saltHex) {
  return crypto.scryptSync(password, Buffer.from(saltHex, 'hex'), 64).toString('hex');
}

function verifyPassword(password, saltHex, expectedHashHex) {
  const actual = Buffer.from(hashPassword(password, saltHex), 'hex');
  const expected = Buffer.from(expectedHashHex, 'hex');
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}

async function createSession(role, subjectId) {
  const token = crypto.randomBytes(32).toString('hex');
  const expiresAt = Date.now() + 1000 * 60 * 60 * 24;
  await pool.execute(
    'INSERT INTO sessions (token, role, subject_id, expires_at) VALUES (?, ?, ?, ?)',
    [token, role, subjectId, expiresAt]
  );
  return token;
}

function requireAuth(expectedRole) {
  return async (req, res, next) => {
    try {
      const authHeader = req.headers.authorization || '';
      const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      if (!token) {
        return res.status(401).json({ error: 'Session expired. Please log in again.' });
      }

      const [rows] = await pool.execute(
        'SELECT token, role, subject_id, expires_at FROM sessions WHERE token = ?',
        [token]
      );
      const session = rows[0];

      if (!session || Number(session.expires_at) < Date.now()) {
        if (session) await pool.execute('DELETE FROM sessions WHERE token = ?', [token]);
        return res.status(401).json({ error: 'Session expired. Please log in again.' });
      }
      if (expectedRole && session.role !== expectedRole) {
        return res.status(403).json({ error: 'Access denied.' });
      }

      req.session = { role: session.role, subjectId: session.subject_id };
      req.token = token;
      next();
    } catch (err) {
      console.error('Auth middleware error:', err);
      return res.status(500).json({ error: 'Authentication check failed.' });
    }
  };
}

// --- Student Auth Routes ---

app.post('/api/auth/register', async (req, res) => {
  try {
    const sn = String(req.body.sn || '').trim();
    const name = String(req.body.name || '').trim();
    const password = String(req.body.password || '');

    if (!/^[A-Za-z\u00C0-\u00FF][A-Za-z\u00C0-\u00FF .,'-]{2,59}$/.test(name)) {
      return res.status(400).json({ error: 'Enter your full name (letters only).' });
    }
    if (!/^(?=.*\d)[\d-]{4,20}$/.test(sn)) {
      return res.status(400).json({ error: 'Student number must be 4-20 characters, numbers and dashes only.' });
    }
    if (password.length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters.' });
    }

    const [existing] = await pool.execute('SELECT sn FROM users WHERE sn = ?', [sn]);
    if (existing.length > 0) {
      return res.status(409).json({ error: 'That student number already has an account. Please log in.' });
    }

    const salt = crypto.randomBytes(16).toString('hex');
    const pwHash = hashPassword(password, salt);

    await pool.execute(
      'INSERT INTO users (sn, name, salt, pw_hash, created_at) VALUES (?, ?, ?, ?, ?)',
      [sn, name, salt, pwHash, Date.now()]
    );

    return res.status(201).json({ message: 'Account created.' });
  } catch (err) {
    if (err && err.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ error: 'That student number already has an account. Please log in.' });
    }
    console.error('Register error:', err);
    return res.status(500).json({ error: 'Server error creating account.' });
  }
});

app.post('/api/auth/login', async (req, res) => {
  try {
    const sn = String(req.body.sn || '').trim();
    const password = String(req.body.password || '');

    if (!sn || !password) {
      return res.status(400).json({ error: 'Enter your student number and password.' });
    }

    const [rows] = await pool.execute('SELECT sn, name, salt, pw_hash FROM users WHERE sn = ?', [sn]);
    const user = rows[0];
    if (!user || !verifyPassword(password, user.salt, user.pw_hash)) {
      return res.status(401).json({ error: 'Wrong student number or password. No account yet? Create one below.' });
    }

    const token = await createSession('student', user.sn);
    return res.json({ token, user: { sn: user.sn, name: user.name } });
  } catch (err) {
    console.error('Login error:', err);
    return res.status(500).json({ error: 'Server error during login.' });
  }
});

app.get('/api/auth/me', requireAuth('student'), async (req, res) => {
  try {
    const [rows] = await pool.execute('SELECT sn, name FROM users WHERE sn = ?', [req.session.subjectId]);
    const user = rows[0];
    if (!user) return res.status(404).json({ error: 'Account not found.' });
    return res.json({ user: { sn: user.sn, name: user.name } });
  } catch (err) {
    console.error('Me error:', err);
    return res.status(500).json({ error: 'Server error loading profile.' });
  }
});

app.post('/api/auth/logout', requireAuth(), async (req, res) => {
  try {
    await pool.execute('DELETE FROM sessions WHERE token = ?', [req.token]);
    return res.json({ message: 'Logged out.' });
  } catch (err) {
    return res.status(500).json({ error: 'Logout failed.' });
  }
});

app.post('/api/auth/change-password', requireAuth('student'), async (req, res) => {
  try {
    const oldPw = String(req.body.oldPw || '');
    const newPw = String(req.body.newPw || '');

    if (!oldPw) {
      return res.status(400).json({ error: 'Current password is required.' });
    }
    if (newPw.length < 6) {
      return res.status(400).json({ error: 'New password must be at least 6 characters.' });
    }
    if (!/\d/.test(newPw)) {
      return res.status(400).json({ error: 'New password must contain at least one number.' });
    }
    if (!/[^A-Za-z0-9]/.test(newPw)) {
      return res.status(400).json({ error: 'New password must contain at least one symbol.' });
    }
    if (oldPw === newPw) {
      return res.status(400).json({ error: 'New password must be different from the current one.' });
    }

    const [rows] = await pool.execute(
      'SELECT sn, salt, pw_hash FROM users WHERE sn = ?',
      [req.session.subjectId]
    );
    const user = rows[0];
    if (!user || !verifyPassword(oldPw, user.salt, user.pw_hash)) {
      return res.status(400).json({ error: 'Current password is incorrect.' });
    }

    const salt = crypto.randomBytes(16).toString('hex');
    const pwHash = hashPassword(newPw, salt);
    await pool.execute('UPDATE users SET salt = ?, pw_hash = ? WHERE sn = ?', [salt, pwHash, user.sn]);

    return res.json({ message: 'Password updated.' });
  } catch (err) {
    console.error('Change password error:', err);
    return res.status(500).json({ error: 'Server error updating password.' });
  }
});

// --- Student Application & Status Routes ---

app.get('/api/applications/mine', requireAuth('student'), async (req, res) => {
  try {
    const [rows] = await pool.execute('SELECT * FROM applications WHERE sn = ?', [req.session.subjectId]);
    const row = rows[0];
    if (!row) return res.json({ application: null });
    return res.json({
      application: {
        id: row.id,
        sn: row.sn,
        name: row.name,
        college: row.college,
        block: row.block,
        transferee: row.transferee,
        photo: row.photo,
        signature: row.signature,
        gName: row.g_name,
        gRelation: row.g_relation,
        gContact: row.g_contact,
        gAddress: row.g_address,
        status: row.status,
        submittedAt: Number(row.submitted_at),
        updatedAt: Number(row.updated_at)
      }
    });
  } catch (err) {
    console.error('Get mine error:', err);
    return res.status(500).json({ error: 'Server error loading application.' });
  }
});

app.post('/api/applications', requireAuth('student'), async (req, res) => {
  try {
    const [existing] = await pool.execute('SELECT id FROM applications WHERE sn = ?', [req.session.subjectId]);
    if (existing.length > 0) {
      return res.status(409).json({ error: 'You have already submitted an application.' });
    }

    const {
      name, college, block, transferee, photo,
      signature, gName, gRelation, gContact, gAddress
    } = req.body;

    if (!name || !college || !block || !transferee || !photo || !signature || !gName || !gRelation || !gContact || !gAddress) {
      return res.status(400).json({ error: 'All application fields, ID picture, and signature are required.' });
    }
    if (!ALLOWED_COLLEGES.includes(String(college).trim())) {
      return res.status(400).json({ error: 'Invalid program selected.' });
    }

    const now = Date.now();
    const [result] = await pool.execute(
      `INSERT INTO applications (
        sn, name, college, block, transferee, photo, signature,
        g_name, g_relation, g_contact, g_address, status, submitted_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PROCESSING', ?, ?)`,
      [
        req.session.subjectId,
        String(name).trim(),
        String(college).trim(),
        String(block).trim(),
        String(transferee).trim(),
        String(photo),
        String(signature),
        String(gName).trim(),
        String(gRelation).trim(),
        String(gContact).trim(),
        String(gAddress).trim(),
        now,
        now
      ]
    );

    return res.status(201).json({ id: result.insertId, status: 'PROCESSING', submittedAt: now });
  } catch (err) {
    if (err && err.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ error: 'You have already submitted an application.' });
    }
    console.error('Create application error:', err);
    return res.status(500).json({ error: 'Server error submitting application.' });
  }
});

app.delete('/api/applications/mine', requireAuth('student'), async (req, res) => {
  try {
    await pool.execute('DELETE FROM applications WHERE sn = ?', [req.session.subjectId]);
    return res.json({ message: 'Application reset.' });
  } catch (err) {
    console.error('Reset application error:', err);
    return res.status(500).json({ error: 'Server error resetting application.' });
  }
});

app.get('/api/status-board', requireAuth('student'), async (req, res) => {
  try {
    const block = String(req.query.block || '').trim();
    const [rows] = block
      ? await pool.execute(
          'SELECT id, sn, name, college, block, status, submitted_at FROM applications WHERE block = ? ORDER BY submitted_at ASC',
          [block]
        )
      : await pool.execute(
          'SELECT id, sn, name, college, block, status, submitted_at FROM applications ORDER BY submitted_at ASC'
        );

    return res.json({
      items: rows.map(r => ({
        id: r.id,
        sn: r.sn,
        name: r.name,
        college: r.college,
        block: r.block,
        status: r.status,
        submittedAt: Number(r.submitted_at)
      }))
    });
  } catch (err) {
    console.error('Status board error:', err);
    return res.status(500).json({ error: 'Server error loading status list.' });
  }
});

app.get('/api/schedule', async (req, res) => {
  try {
    const [items] = await pool.execute('SELECT id, subject, time_slot AS `time` FROM schedule_items ORDER BY id ASC');
    res.json({ items });
  } catch (err) {
    console.error('Schedule error:', err);
    res.status(500).json({ error: 'Server error loading schedule.' });
  }
});

// --- Admin Routes ---

app.post('/api/admin/login', async (req, res) => {
  try {
    const username = String(req.body.username || '').trim();
    const password = String(req.body.password || '');

    if (username !== ADMIN_USER || password !== ADMIN_PASS) {
      return res.status(401).json({ error: 'Invalid admin username or password.' });
    }

    const token = await createSession('admin', username);
    return res.json({ token, admin: { username } });
  } catch (err) {
    console.error('Admin login error:', err);
    return res.status(500).json({ error: 'Server error during admin sign in.' });
  }
});

app.get('/api/admin/me', requireAuth('admin'), (req, res) => {
  return res.json({ admin: { username: req.session.subjectId } });
});

app.get('/api/admin/applications', requireAuth('admin'), async (req, res) => {
  try {
    const college = String(req.query.college || '').trim();
    const block = String(req.query.block || '').trim();
    const status = String(req.query.status || '').trim();
    const q = String(req.query.q || '').trim().toLowerCase();

    let sql = 'SELECT * FROM applications WHERE 1=1';
    const params = [];

    if (college) { sql += ' AND college = ?'; params.push(college); }
    if (block) { sql += ' AND block = ?'; params.push(block); }
    if (status) { sql += ' AND status = ?'; params.push(status); }

    sql += ' ORDER BY submitted_at ASC';
    let [rows] = await pool.execute(sql, params);

    if (q) {
      rows = rows.filter(r =>
        r.name.toLowerCase().includes(q) ||
        r.sn.toLowerCase().includes(q) ||
        r.block.toLowerCase().includes(q)
      );
    }

    return res.json({
      applications: rows.map(r => ({
        id: r.id,
        sn: r.sn,
        name: r.name,
        college: r.college,
        block: r.block,
        transferee: r.transferee,
        photo: r.photo,
        signature: r.signature,
        gName: r.g_name,
        gRelation: r.g_relation,
        gContact: r.g_contact,
        gAddress: r.g_address,
        status: r.status,
        submittedAt: Number(r.submitted_at),
        updatedAt: Number(r.updated_at)
      }))
    });
  } catch (err) {
    console.error('Admin applications error:', err);
    return res.status(500).json({ error: 'Server error loading applications.' });
  }
});

app.patch('/api/admin/applications/:id/status', requireAuth('admin'), async (req, res) => {
  try {
    const id = Number(req.params.id);
    const status = String(req.body.status || '').trim();

    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'Invalid application ID.' });
    }
    if (!ALLOWED_STATUSES.includes(status)) {
      return res.status(400).json({ error: 'Status must be QUEUING, PROCESSING, or READY TO CLAIM.' });
    }

    const now = Date.now();
    const [result] = await pool.execute(
      'UPDATE applications SET status = ?, updated_at = ? WHERE id = ?',
      [status, now, id]
    );
    if (result.affectedRows === 0) {
      return res.status(404).json({ error: 'Application not found.' });
    }

    return res.json({ id, status, updatedAt: now });
  } catch (err) {
    console.error('Update status error:', err);
    return res.status(500).json({ error: 'Server error updating status.' });
  }
});

app.post('/api/admin/schedule', requireAuth('admin'), async (req, res) => {
  try {
    const subject = String(req.body.subject || '').trim();
    const time = String(req.body.time || '').trim();
    if (!subject || !time) {
      return res.status(400).json({ error: 'Subject and time are required.' });
    }
    const [result] = await pool.execute(
      'INSERT INTO schedule_items (subject, time_slot, created_at) VALUES (?, ?, ?)',
      [subject, time, Date.now()]
    );
    return res.status(201).json({ id: result.insertId, subject, time });
  } catch (err) {
    console.error('Add schedule error:', err);
    return res.status(500).json({ error: 'Server error adding schedule item.' });
  }
});

app.delete('/api/admin/schedule/:id', requireAuth('admin'), async (req, res) => {
  try {
    const id = Number(req.params.id);
    await pool.execute('DELETE FROM schedule_items WHERE id = ?', [id]);
    return res.json({ deleted: id });
  } catch (err) {
    console.error('Delete schedule error:', err);
    return res.status(500).json({ error: 'Server error deleting schedule item.' });
  }
});

initDb()
  .then(() => {
    app.listen(PORT, () => {
      console.log(`RTU Pasig ID Portal running at http://localhost:${PORT}`);
      console.log(`Student Portal: http://localhost:${PORT}/index.html`);
      console.log(`Admin Control:  http://localhost:${PORT}/admin.html`);
    });
  })
  .catch(err => {
    console.error('MySQL startup error:', err && err.message ? err.message : err);
    process.exit(1);
  });
