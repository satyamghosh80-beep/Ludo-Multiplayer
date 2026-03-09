const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

// Serve the HTML file whenever a user visits the root URL
app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'u.html'));
});

// Store active game rooms
const rooms = {};

// Helper function to generate a unique 6-character room code
function generateRoomCode() {
    return Math.random().toString(36).substring(2, 8).toUpperCase();
}

io.on('connection', (socket) => {
    console.log('Player connected:', socket.id);
    let currentRoom = null;

    // Handle a player joining or creating a room
    socket.on('joinGame', (requestedRoom) => {
        let roomCode = requestedRoom;
        
        // BUG 1 FIX: Only auto-generate if they DON'T have a link at all.
        if (!roomCode) {
            roomCode = generateRoomCode();
        }

        // BUG 1 FIX: If they HAVE a link, but the room was cleared, recreate it with THEIR link code.
        if (!rooms[roomCode]) {
            rooms[roomCode] = {
                players: [],
                started: false,
                colors: ['red', 'green', 'yellow', 'blue'],
                timer: null
            };
        }

        let room = rooms[roomCode];

        // Reject connection if the room is full or already playing
        if (room.started || room.players.length >= 4) {
            socket.emit('gameError', 'Room is full or the game has already started.');
            return;
        }

        // Assign the next available color to the player
        let color = room.colors.shift();
        room.players.push({ id: socket.id, color: color });
        
        socket.join(roomCode);
        currentRoom = roomCode;

        // Notify the player they successfully joined
        socket.emit('joined', { roomCode, myColor: color, playerCount: room.players.length });
        
        // Notify everyone in the room about the new player count
        io.to(roomCode).emit('playerUpdate', room.players.length);

        // --- Game Start Logic ---
        if (room.players.length === 4) {
            if (room.timer) clearTimeout(room.timer);
            room.started = true;
            io.to(roomCode).emit('startGame', room.players.map(p => p.color));
        } 
        else if (room.players.length >= 2 && !room.timer) {
            room.timer = setTimeout(() => {
                if (!room.started && room.players.length >= 2) {
                    room.started = true;
                    io.to(roomCode).emit('startGame', room.players.map(p => p.color));
                }
            }, 15000); // 15 seconds
        }
    });

    // Handle dice rolls
    socket.on('requestRoll', (roomCode) => {
        if (rooms[roomCode]) {
            const diceVal = Math.floor(Math.random() * 6) + 1;
            io.to(roomCode).emit('diceRolled', { diceVal });
        }
    });

    // Handle token movements
    socket.on('requestMove', (data) => {
        if (rooms[data.roomCode]) {
            io.to(data.roomCode).emit('tokenMoved', { color: data.color, idx: data.idx });
        }
    });

    // Handle quick chat messages
    socket.on('sendChat', (data) => {
        if (rooms[data.roomCode]) {
            io.to(data.roomCode).emit('chatReceived', { color: data.color, text: data.text });
        }
    });

    // Handle player disconnects
    socket.on('disconnect', () => {
        console.log('Player disconnected:', socket.id);
        
        if (currentRoom && rooms[currentRoom]) {
            let room = rooms[currentRoom];
            
            // BUG 3 FIX: Safely remove player from the array to prevent memory leaks
            const index = room.players.findIndex(p => p.id === socket.id);
            if (index !== -1) {
                let p = room.players.splice(index, 1)[0];
                
                // Only return the color to the pool if the game hasn't started
                if (!room.started) {
                    room.colors.unshift(p.color); 
                    io.to(currentRoom).emit('playerUpdate', room.players.length);
                }
            }
            
            // Stop the auto-start timer if players drop below 2
            if (room.players.length < 2 && room.timer) {
                clearTimeout(room.timer);
                room.timer = null;
            }
            
            // If the room is completely empty, clean it up from memory
            if (room.players.length === 0) {
                if (room.timer) clearTimeout(room.timer);
                delete rooms[currentRoom];
            }
        }
    });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
    console.log(`Ludo server is running on port ${PORT}`);
});
