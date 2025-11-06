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
const LOGOUT_URL = process.env.LOGOUT_URL;
// Parse the polling interval from .env, with a default of 10 seconds (10000 ms)
const POLLING_INTERVAL_MS = parseInt(process.env.POLLING_INTERVAL_MS || '10000', 10);
const credentials = {
  username: process.env.MY_APP_USERNAME,
  password: process.env.MY_APP_PASSWORD
};

// --- Validation Check ---
if (!LOGIN_URL || !DATA_URL || !credentials.username || !credentials.password) {
  console.error('Error: Missing required environment variables.');
  console.error('Please check your .env file or environment settings.');
  process.exit(1);
}

// --- API Client Setup ---
const cookieJar = new CookieJar();
const api = wrapper(axios.create({ jar: cookieJar }));

// --- Polling State ---
let isPollingActive = false;
let pollingIntervalId = null;
let lastPolledData = null; // Cache for last polled data

// --- HTTP Server Setup ---
const server = http.createServer((req, res) => {
  if (req.url === '/') {
    // Serve index.html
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
  
  // Immediately send cached data to the new client
  if (lastPolledData) {
    console.log('Sending cached data to new client.');
    ws.send(JSON.stringify(lastPolledData));
  }

  // Start polling only if this is the first client
  if (wss.clients.size === 1 && !isPollingActive) {
    startPolling();
  }

  ws.on('close', () => {
    console.log(`Client disconnected. Total clients: ${wss.clients.size}`);
    
    // Stop polling if this was the last client
    if (wss.clients.size === 0 && isPollingActive) {
      stopPolling();
    }
  });
});

/**
 * Broadcasts data to all clients and caches it.
 */
function broadcastData(data) {
  // Store the data in the cache
  lastPolledData = data; 
  
  const jsonData = JSON.stringify(data);
  wss.clients.forEach((client) => {
    if (client.readyState === client.OPEN) {
      client.send(jsonData);
    }
  });
}

// --- Polling Logic ---

/**
 * Starts the entire login and polling process.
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
 * Stops the polling, logs out, and clears the cache.
 */
async function stopPolling() {
  if (!isPollingActive) return; // Already stopped
  
  console.log('Last client disconnected. Stopping poller...');
  isPollingActive = false;
  lastPolledData = null; // Clear the cache
  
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
 */
async function login() {
  console.log(`Attempting to log in to: ${LOGIN_URL}`);
  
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
 * Attempts to log out and clear the session cookie.
 */
async function logout() {
  if (!LOGOUT_URL) {
    console.log('No LOGOUT_URL defined. Clearing local cookies.');
    await cookieJar.removeAllCookies(); // Clear local jar
    return;
  }

  try {
    console.log(`Attempting to log out from: ${LOGOUT_URL}`);
    await api.get(LOGOUT_URL);
    console.log('Logout successful, session invalidated.');
  } catch (error) {
    console.error('Logout request failed:', error.message);
  } finally {
    // Always clear the local cookie jar
    await cookieJar.removeAllCookies();
  }
}

/**
 * Processes the raw JSON data into the format the frontend needs.
 */
function processData(rawData) {
  // Ensure rawData is an array
  if (!Array.isArray(rawData)) {
    console.error('Expected raw data to be an array, but received:', rawData);
    return [];
  }

  return rawData.map(device => {
    // Format lastActive date
    let lastActiveDate = 'N/A';
    if (device.lastActive) {
      try {
        // Using 'de-DE' for German locale as an example,
        // 'en-US' or 'en-CA' would also work.
        lastActiveDate = new Date(device.lastActive).toLocaleString(undefined, {
            dateStyle: 'medium',
            timeStyle: 'medium',
            hour12: false
        });
      } catch (e) { /* ignore invalid date */ }
    }
    
    // Helper to format numbers
    const formatNum = (num, precision = 2) => {
      return (typeof num === 'number') ? num.toFixed(precision) : 'N/A';
    };
    
   // Program number to name mapping
   const getProgramName = (num) => {
    // This is the mapping logic that was missing
    switch (num) {
      case 1: return "";
      case 2: return "Schrühbrand 1000°C";
      case 3: return "";
      case 4: return "";
      case 5: return "Glasurbrand Cone 7 / 1225°C";
      case 6: return "";
      default: return "Unknown/None";
    }
  };

    const currentProgNumber = device.progNumber || 0;
    const currentSegmentMode = device.segmentMode || 'N/A'; // Get mode

    // NEW: Segment mode to name mapping
    const getSegmentName = (mode) => {
      switch (mode) {
        case 'DWELL': return "Halten";
        case 'RMP_UP': return "Geregeltes Aufheizen";
        case 'RMP_DN': return "Geregeltes Abkühlen";
        case 'SKP_UP': return "Ungeregeltes Aufheizen (Volldampf)";
        case 'SKP_DN': return "Ungeregeltes Abkühlen";
        case 'N/A': return "N/A";
        default: return mode; // Return the raw value if unknown
      }
    };

    return {
      name: device.name || 'Unnamed Device',
      segmentMode: currentSegmentMode,
      segmentName: getSegmentName(currentSegmentMode), // NEW
      lastActive: lastActiveDate,
      value: formatNum(device.value),
      setpoint: formatNum(device.setpoint),
      lpValue: formatNum(device.lpValue),
      processStatus: device.processStatus || 'N/A',
      remainingSegmentSeconds: device.remainingSegmentSeconds || 0,
      progNumber: currentProgNumber,
      programName: getProgramName(currentProgNumber), // NEW
      segNumber: device.segNumber || 0
    };
  });
}

/**
 * Fetches the JSON data from the API, processes it, and broadcasts it.
 */
async function fetchData() {
  // Only fetch if polling is supposed to be active
  if (!isPollingActive) return; 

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
        stopPolling(); // Stop polling, will require client reconnect
    }
  }
}


// --- Start Server ---
server.listen(PORT, () => {
  console.log(`Server started on http://localhost:${PORT}`);
  console.log('Waiting for the first client to connect to start polling...');
});