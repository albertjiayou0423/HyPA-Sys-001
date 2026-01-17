const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const multer = require('multer');
const { v4: uuidv4 } = require('uuid');
const schedule = require('node-schedule');

const app = express();
app.use(cors());
app.use(express.json());
const server = http.createServer(app);
const io = new Server(server, {
    cors: {
        origin: "*",
        methods: ["GET", "POST"]
    }
});

const PORT = 3001;
const UPLOADS_DIR = path.join(__dirname, 'uploads');
const DATA_DIR = path.join(__dirname, 'data');

if (!fs.existsSync(UPLOADS_DIR)) fs.mkdirSync(UPLOADS_DIR);
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR);

app.use('/uploads', express.static(UPLOADS_DIR));
// Serve the built client
app.use(express.static(path.join(__dirname, '../client/dist')));

// Data storage
let devices = {}; // active devices by socket.id
let groups = [];
let schedules = [];

try {
    groups = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'groups.json'), 'utf8'));
} catch (e) { groups = []; }

try {
    schedules = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'schedules.json'), 'utf8'));
} catch (e) { schedules = []; }

function saveGroups() {
    fs.writeFileSync(path.join(DATA_DIR, 'groups.json'), JSON.stringify(groups));
}

function saveSchedules() {
    fs.writeFileSync(path.join(DATA_DIR, 'schedules.json'), JSON.stringify(schedules));
}

// Multer config
const storage = multer.diskStorage({
    destination: UPLOADS_DIR,
    filename: (req, file, cb) => {
        const ext = path.extname(file.originalname);
        cb(null, `${Date.now()}-${uuidv4()}${ext}`);
    }
});
const upload = multer({ storage });

// API Routes
app.get('/api/files', (req, res) => {
    fs.readdir(UPLOADS_DIR, (err, files) => {
        if (err) return res.status(500).json({ error: err.message });
        res.json(files.map(f => ({ name: f, url: `/uploads/${f}` })));
    });
});

app.post('/api/upload', upload.single('file'), (req, res) => {
    res.json({ name: req.file.filename, url: `/uploads/${req.file.filename}` });
});

app.get('/api/groups', (req, res) => res.json(groups));
app.post('/api/groups', (req, res) => {
    groups = req.body;
    saveGroups();
    res.json({ success: true });
});

app.get('/api/schedules', (req, res) => res.json(schedules));
app.post('/api/schedules', (req, res) => {
    schedules = req.body;
    saveSchedules();
    initSchedules();
    res.json({ success: true });
});

app.get('/api/devices', (req, res) => res.json(Object.values(devices)));

// Catch-all to serve React app
app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api') || req.path.startsWith('/uploads')) return next();
    res.sendFile(path.join(__dirname, '../client/dist/index.html'));
});

// Socket.io
io.on('connection', (socket) => {
    console.log('Client connected:', socket.id);

    socket.on('register', (data) => {
        const { type, name, id } = data;
        if (type === 'player') {
            devices[socket.id] = {
                id: id || socket.id,
                name: name || `Player ${socket.id.slice(0, 4)}`,
                socketId: socket.id,
                ip: socket.handshake.address
            };
            io.emit('device_list', Object.values(devices));
        }
    });

    socket.on('command', (payload) => {
        const { targets, type, content, priority } = payload;

        let targetSocketIds = [];
        if (targets.includes('all')) {
            targetSocketIds = Object.keys(devices);
        } else {
            // targets can be device IDs or group IDs
            targets.forEach(tId => {
                // Check if it's a group
                const group = groups.find(g => g.id === tId);
                if (group) {
                    group.deviceIds.forEach(dId => {
                        const d = Object.values(devices).find(device => device.id === dId);
                        if (d) targetSocketIds.push(d.socketId);
                    });
                } else {
                    // Check if it's a device
                    const d = Object.values(devices).find(device => device.id === tId);
                    if (d) targetSocketIds.push(d.socketId);
                }
            });
        }

        // De-duplicate
        targetSocketIds = [...new Set(targetSocketIds)];
        targetSocketIds.forEach(sid => {
            io.to(sid).emit('play', { type, content, priority });
        });
    });

    socket.on('disconnect', () => {
        if (devices[socket.id]) {
            delete devices[socket.id];
            io.emit('device_list', Object.values(devices));
        }
    });
});

// Scheduler logic
let activeJobs = [];
function initSchedules() {
    activeJobs.forEach(job => job.cancel());
    activeJobs = [];

    schedules.forEach(sched => {
        if (!sched.enabled) return;
        const job = schedule.scheduleJob(sched.cron, () => {
            console.log(`Executing scheduled task: ${sched.name}`);
            const payload = {
                targets: sched.targets,
                type: sched.type,
                content: sched.content,
                priority: 'normal'
            };
            // Reuse logic for target resolution
            let targetSocketIds = [];
            if (payload.targets.includes('all')) {
                targetSocketIds = Object.keys(devices);
            } else {
                payload.targets.forEach(tId => {
                    const group = groups.find(g => g.id === tId);
                    if (group) {
                        group.deviceIds.forEach(dId => {
                            const d = Object.values(devices).find(device => device.id === dId);
                            if (d) targetSocketIds.push(d.socketId);
                        });
                    } else {
                        const d = Object.values(devices).find(device => device.id === tId);
                        if (d) targetSocketIds.push(d.socketId);
                    }
                });
            }
            [...new Set(targetSocketIds)].forEach(sid => {
                io.to(sid).emit('play', payload);
            });
        });
        if (job) activeJobs.push(job);
    });
}

server.listen(PORT, '0.0.0.0', () => {
    console.log(`PA Server running on http://0.0.0.0:${PORT}`);
    initSchedules();
});
