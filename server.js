const express = require('express');
const cors = require('cors');
const { Pool } = require('pg');
const path = require('path');
const http = require('http');
const { Server } = require("socket.io");

const app = express();
const server = http.createServer(app);

// Add every origin you serve the game from (custom domain, preview URLs, www).
const ALLOWED_ORIGINS = [
  "https://chaturanga.quarry.dpdns.org",
  "https://www.chaturanga.quarry.dpdns.org"
];

const corsOptions = {
  origin: (origin, callback) =>
    (!origin || ALLOWED_ORIGINS.includes(origin))
      ? callback(null, true)
      : callback(new Error("Not allowed by CORS")),
  methods: ["GET", "POST"]
};

const io = new Server(server, {
  cors: corsOptions
});

// 🛡️ Sentinel: strict CORS on every Express route
app.use(cors(corsOptions));
app.use(express.json());

// Database connection
const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: { rejectUnauthorized: true }
});

pool.query(`CREATE TABLE IF NOT EXISTS strategy_traps (id SERIAL PRIMARY KEY, move TEXT NOT NULL);`)
    .then(() => console.log("Database tables synchronized successfully"))
    .catch(err => console.error("Database sync error:", err.message));

// 🛡️ Sentinel: 20 writes per minute per IP, and a hard cap on stored rows
const MAX_ROWS = 5000;
const RATE_WINDOW_MS = 60000;
const MAX_WRITES_PER_WINDOW = 20;
const writeHits = new Map();

function rateLimit(req, res, next) {
    const key = req.ip || "unknown";
    const now = Date.now();
    const entry = writeHits.get(key);
    if (!entry || now - entry.start > RATE_WINDOW_MS) {
        writeHits.set(key, { start: now, count: 1 });
        return next();
    }
    if (entry.count >= MAX_WRITES_PER_WINDOW) {
        return res.status(429).json({ success: false, error: "Too many requests" });
    }
    entry.count++;
    next();
}

app.post('/api/save-strategy', rateLimit, async (req, res) => {
    try {
        const { move } = req.body;
        if (!move || typeof move !== 'string' || move.length > 500) return res.status(400).json({ success: false, message: "Invalid move provided" });

        const count = await pool.query('SELECT COUNT(*)::int AS n FROM strategy_traps');
        if (count.rows[0].n >= MAX_ROWS) return res.status(507).json({ success: false, error: "Storage full" });

        await pool.query('INSERT INTO strategy_traps (move) VALUES ($1)', [move]);
        res.json({ success: true });
    } catch (err) {
        console.error("Database error in /api/save-strategy:", err.message);
        res.status(500).json({ success: false, error: "Internal server error" });
    }
});

app.get('/api/get-strategies', async (req, res) => {
    try {
        const result = await pool.query('SELECT move FROM strategy_traps ORDER BY id DESC LIMIT 50');
        res.json({ traps: result.rows.map(r => r.move) });
    } catch (err) {
        res.json({ traps: [] });
    }
});

// Socket.IO Logic — one room per game.
// The client joins with the code from its URL (?room=AB12C) and moves only reach that room.
io.on('connection', (socket) => {
    console.log('A user connected:', socket.id);

    socket.on('joinRoom', (roomId) => {
        if (typeof roomId !== 'string' || !/^[A-Z0-9]{4,8}$/.test(roomId)) {
            console.warn(`Rejected room id from ${socket.id}`);
            return;
        }
        socket.join(roomId);
        socket.data.room = roomId;
    });

    socket.on('playerMove', (moveData) => {
        if (!socket.data.room) return;
        // 🛡️ Sentinel: validate the payload before forwarding it
        if (moveData && typeof moveData.from === 'string' && typeof moveData.to === 'string' && typeof moveData.nextTurn === 'boolean' && moveData.from.length <= 10 && moveData.to.length <= 10) {
            socket.to(socket.data.room).emit('updateBoard', {
                from: moveData.from,
                to: moveData.to,
                nextTurn: moveData.nextTurn
            });
        } else {
            console.warn(`Invalid playerMove payload from ${socket.id}`);
        }
    });

    socket.on('disconnect', () => {
        console.log('User disconnected:', socket.id);
    });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
    console.log(`Server with Socket.IO is running on port ${PORT}`);
});
