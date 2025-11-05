// --- Imports ---
require('dotenv').config(); 
const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws'); 
const axios = require('axios');
const { CookieJar } = require('tough-cookie');
const { wrapper } = require('axios-cookiejar-support');

// --- Configuration ---
const PORT = process.env.PORT || 3000;
const LOGIN_URL = process.env.LOGIN_URL;
const DATA_URL = process.env.DATA_URL;
const LOGOUT_URL = process.env.LOGOUT_URL; // NEW: For logging out
const POLLING_INTERVAL_MS = 10000; 
const credentials = {
  username: process.env.MY_APP_USERNAME,
  password: process.env.MY_APP_PASSWORD
};

// ... validation check ...
if (!LOGIN_URL || !DATA_URL || !credentials.username || !credentials.password) {
  console.error('Error: Missing required environment variables.');
  process.exit(1);
}


// --- API Client Setup ---
const cookieJar = new CookieJar();
const api = wrapper(axios.create({ jar: cookieJar }));

// --- NEW: Polling State ---
let isPollingActive = false;
let pollingIntervalId = null;


// --- HTTP Server Setup ---
const server = http.createServer((req, res) => {
  if (req.url === '/') {
    // ... serve index.html ...
    fs.readFile(path.join(__dirname, 'index.html'), (err, data) => {
      if (err) {
        res.writeHead(500);
        res.end('Error loading index.html');
        return;
      }
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end(data);
    });
  } else {
    res.writeHead(404);
    res.end('Not Found');
  }
});

// --- WebSocket Server Setup ---
const wss = new WebSocketServer({ server });

wss.on('connection', (ws) => {
  console.log(`Client connected. Total clients: ${wss.clients.size}`);
  
  // MODIFIED: Start polling only if this is the first client
  if (wss.clients.size === 1 && !isPollingActive) {
    startPolling();
  }

  ws.on('close', () => {
    console.log(`Client disconnected. Total clients: ${wss.clients.size}`);
    
    // MODIFIED: Stop polling if this was the last client
    if (wss.clients.size === 0 && isPollingActive) {
      stopPolling();
    }
  });
});

function broadcastData(data) {
  // ... (no changes here)
  const jsonData = JSON.stringify(data);
  wss.clients.forEach((client) => {
    if (client.readyState === client.OPEN) {
      client.send(jsonData);
    }
  });
}

// --- Polling Logic ---

/**
 * NEW: Starts the entire login and polling process.
 */
async function startPolling() {
  if (isPollingActive) return; // Already running
  
  console.log('First client connected. Starting poller...');
  isPollingActive = true;

  const loggedIn = await login();
  if (loggedIn) {
    await fetchData(); // Run once immediately
    // Start the interval and store its ID
    pollingIntervalId = setInterval(fetchData, POLLING_INTERVAL_MS);
  } else {
    console.error('Could not start polling (login failed).');
    isPollingActive = false; // Reset state so next client can retry
  }
}

/**
 * NEW: Stops the polling and logs out.
 */
async function stopPolling() {
  if (!isPollingActive) return; // Already stopped
  
  console.log('Last client disconnected. Stopping poller...');
  isPollingActive = false;
  
  // Clear the interval
  if (pollingIntervalId) {
    clearInterval(pollingIntervalId);
    pollingIntervalId = null;
  }
  
  // Attempt to log out and clear the session
  await logout();
}

/**
 * Performs the initial login to establish a session.
 * (No changes inside this function)
 */
async function login() {
  console.log(`Attempting to log in to: ${LOGIN_URL}`);
  // ... (rest of login function is unchanged)
  const loginData = new URLSearchParams();
  loginData.append('username', credentials.username);
  loginData.append('password', credentials.password);

  try {
    await api.post(LOGIN_URL, loginData, {
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    });
    console.log('Login successful, session established.');
    return true;
  } catch (error) {
    console.error('Login failed:', error.message);
    return false;
  }
}

/**
 * NEW: Attempts to log out and clear the session cookie.
 */
async function logout() {
  if (!LOGOUT_URL) {
    console.log('No LOGOUT_URL defined. Clearing local cookies.');
    await cookieJar.removeAllCookies(); // Clear local jar
    return;
  }

  try {
    console.log(`Attempting to log out from: ${LOGOUT_URL}`);
    await api.get(LOGOUT_URL); // Or .post() if required by your API
    console.log('Logout successful, session invalidated.');
  } catch (error) {
    console.error('Logout request failed:', error.message);
  } finally {
    // Always clear the local cookie jar
    await cookieJar.removeAllCookies();
  }
}


/**
 * Processes the raw JSON data.
 * (No changes inside this function)
 */
function processData(rawData) {
  return rawData.map(device => {
    // ... (rest of processData function is unchanged)
    let lastActiveDate = 'N/A';
    if (device.lastActive) {
      try {
        lastActiveDate = new Date(device.lastActive).toLocaleString('de-DE', {
            dateStyle: 'medium',
            timeStyle: 'medium'
        });
      } catch (e) { /* ignore */ }
    }
    return {
      name: device.name || 'Unnamed Device',
      segmentMode: device.segmentMode,
      lastActive: lastActiveDate,
      value: device.value ? device.value.toFixed(2) : 'N/A',
      setpoint: device.setpoint ? device.setpoint.toFixed(2) : 'N/c',
      lpValue: device.lpValue ? device.lpValue.toFixed(2) : 'N/A',
      processStatus: device.processStatus,
      remainingSegmentSeconds: device.remainingSegmentSeconds,
      progNumber: device.progNumber,
      segNumber: device.segNumber
    };
  });
}

/**
 * Fetches the JSON data and broadcasts it.
 * (No changes inside this function)
 */
async function fetchData() {
  console.log(`Polling for new data from: ${DATA_URL}`);
  try {
    const response = await api.get(DATA_URL);
    const processedData = processData(response.data);
    console.log(`Broadcasting data for ${processedData.length} device(s)`);
    broadcastData(processedData);
  } catch (error) {
    console.error('Failed to fetch data:', error.message);
    if (error.response && (error.response.status === 401 || error.response.status === 403)) {
        console.log('Session may have expired. Stopping poller.');
        // Stop polling completely, clients will need to reconnect to restart
        stopPolling(); 
        // We could also try to re-login automatically, but stopping is safer
        // to prevent spamming a failing login.
    }
  }
}


// --- Start Everything ---
// MODIFIED: We no longer call main() here.
// We only start the server. The polling is now triggered by clients.
server.listen(PORT, () => {
  console.log(`Server started on http://localhost:${PORT}`);
  console.log('Waiting for the first client to connect to start polling...');
});