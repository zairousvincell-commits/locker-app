import { initializeApp } from "https://www.gstatic.com/firebasejs/9.23.0/firebase-app.js";
import { getAuth, signInWithEmailAndPassword, onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/9.23.0/firebase-auth.js";
import { getDatabase, ref, onValue, push, update, get, runTransaction, set } from "https://www.gstatic.com/firebasejs/9.23.0/firebase-database.js";
import { getStorage, ref as sRef, uploadBytes, getDownloadURL } from "https://www.gstatic.com/firebasejs/9.23.0/firebase-storage.js";

// --- FIREBASE CONFIGURATION ---
const firebaseConfig = {
    apiKey: "AIzaSyCA9WYXtv_-SBu0mXuenjIweUjgm8qza9Y",
    authDomain: "slsu-eexpress-plus.firebaseapp.com",
    databaseURL: "https://slsu-eexpress-plus-default-rtdb.asia-southeast1.firebasedatabase.app",
    projectId: "slsu-eexpress-plus",
    storageBucket: "slsu-eexpress-plus.firebasestorage.app",
    messagingSenderId: "1077938592700",
    appId: "1:1077938592700:web:0616ecbb43c611c8c269b9"
};

const app = initializeApp(firebaseConfig);
const auth = getAuth();
const db = getDatabase(app);
const storage = getStorage(app);

// --- GLOBAL STATE ---
let systemInit = false; 
let lastLockState = { 1: true, 2: true };
let selPayment = "Prepaid";
let walletBal = null; // Changed to null to ensure we wait for Cloud data
let securityTimer = null; // For the 15s Door Alarm

// --- UI HELPERS ---

window.notify = (msg, type = "info") => {
    const container = document.getElementById('toast-container');
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    toast.innerHTML = `<span>${type === 'success' ? '✅' : '🚨'}</span> ${msg}`;
    container.appendChild(toast);
    setTimeout(() => toast.classList.add('show'), 100);
    setTimeout(() => {
        toast.classList.remove('show');
        setTimeout(() => toast.remove(), 500);
    }, 3500);
};

window.toggleLoader = (show, text = "POWERING UP...") => {
    const loader = document.getElementById('loading-overlay');
    const lText = document.getElementById('loading-text');
    if (lText) lText.innerText = text;
    if (loader) loader.style.display = show ? 'flex' : 'none';
};

// --- SECURITY TIMER (15 SECONDS) ---
window.startDoorTimer = (n) => {
    if (securityTimer) clearTimeout(securityTimer);
    console.log(`Security Timer Live: Locker 0${n}`);

    securityTimer = setTimeout(async () => {
        const snap = await get(ref(db, `system_control/locker_${n}`));
        const state = snap.val();

        // If door is still UNLOCKED or OPEN after 15s
        if (state.lock_command === "UNLOCKED" || state.door_state === "OPEN") {
            await update(ref(db, `system_control/locker_${n}`), { buzzer_alarm: true });
            notify(`🚨 SECURITY ALERT: Locker 0${n} is still OPEN!`, "error");
            document.body.classList.add("alarm-pulse"); // Visual Alarm
        }
    }, 15000); 
};

window.stopDoorAlarm = async (n) => {
    if (securityTimer) clearTimeout(securityTimer);
    document.body.classList.remove("alarm-pulse");
    await update(ref(db, `system_control/locker_${n}`), { 
        lock_command: "LOCKED", 
        buzzer_alarm: false 
    });
};

// --- AUTHENTICATION ---
document.getElementById("loginBtn").onclick = async () => {
    const email = document.getElementById("emailField").value;
    const pass = document.getElementById("passwordField").value;
    if(!email || !pass) return notify("Enter Credentials", "error");

    toggleLoader(true, "AUTHORIZING...");
    try {
        const userCredential = await signInWithEmailAndPassword(auth, email, pass);
        const role = (userCredential.user.uid === "CzTMNl1oIwefB1t6iuVa6Cg65dD3") ? "courier" : "recipient";
        localStorage.setItem("userRole", role);
        notify("Access Granted", "success");
        location.reload(); 
    } catch (e) {
        toggleLoader(false);
        notify("Access Denied", "error");
    }
};

onAuthStateChanged(auth, (user) => {
    if (user) {
        window.userRole = localStorage.getItem("userRole") || "";
        document.getElementById("auth-overlay").style.display = "none";
        document.getElementById("app-body").style.display = "flex";
        document.getElementById("nav-courier").style.display = window.userRole === "courier" ? "flex" : "none";
        document.getElementById("nav-recipient").style.display = window.userRole === "recipient" ? "flex" : "none";
        showPane(window.userRole === "courier" ? "c-dashboard" : "r-dashboard");
        startGlobalListeners();
    } else {
        document.getElementById("auth-overlay").style.display = "flex";
        document.getElementById("app-body").style.display = "none";
    }
});

// --- CORE SYSTEM LISTENERS ---
function startGlobalListeners() {
    const userUID = auth.currentUser.uid;

    // 1. CLOUD-FIRST WALLET LISTENER (Fixed Reset Issue)
    onValue(ref(db, `user_wallets/${userUID}`), (snap) => {
        const val = snap.val();
        // If wallet doesn't exist, initialize it with 100 once
        if (val === null) {
            walletBal = 100.00;
            set(ref(db, `user_wallets/${userUID}`), 100.00);
        } else {
            walletBal = parseFloat(val);
        }
        const balUI = document.getElementById('wallet-bal');
        if(balUI) balUI.innerText = walletBal.toFixed(2);
    });

    // 2. Revenue Tracker
    onValue(ref(db, "system_stats/total_revenue"), (snap) => {
        const rev = snap.val() || 0;
        const el = document.getElementById('total-rev');
        if(el) el.innerText = rev.toFixed(2);
    });

    // 3. Locker & Availability Monitoring
    onValue(ref(db, "system_control"), (snapshot) => {
        const data = snapshot.val();
        if (!data) return;
        [1, 2].forEach(num => {
            const locker = data[`locker_${num}`];
            const card = document.getElementById(`grid-l${num}`);
            const statusLabel = document.getElementById(`status-l${num}`);
            if (card && locker) {
                const isOcc = locker.is_occupied;
                card.className = isOcc ? "locker-card locker-occupied" : "locker-card locker-available";
                if(statusLabel) statusLabel.innerText = isOcc ? "LOCKED" : "READY";

                if (systemInit && lastLockState[num] === true && isOcc === false && window.userRole === 'courier') {
                    notify(`Locker 0${num} is now AVAILABLE!`, "success");
                }
                lastLockState[num] = isOcc;
            }
        });
        systemInit = true;
    });

    // 4. Parcel & Billing Logic
    onValue(ref(db, "parcels"), (snapshot) => {
        const pending = document.getElementById("pending-list");
        const courierHist = document.getElementById("courier-past-list");
        const recipientActive = document.getElementById("recipient-content");
        const recipientHist = document.getElementById("history-content");

        if (pending) pending.innerHTML = "";
        if (courierHist) courierHist.innerHTML = "";
        if (recipientActive) recipientActive.innerHTML = "";
        if (recipientHist) recipientHist.innerHTML = "";

        snapshot.forEach((child) => {
            const p = child.val();
            const id = child.key;
            const activityHtml = `<div class="activity-item"><span><b>${p.receiver}</b> (L-${p.locker})<br><small>${p.timestamp}</small></span><span class="status-tag">${p.status}</span></div>`;

            if (window.userRole === "courier") {
                if (p.status === "Picked Up" || p.status === "Completed") courierHist.innerHTML += activityHtml;
                else pending.innerHTML += activityHtml;
            } else {
                if (p.status === "Picked Up" || p.status === "Completed") {
                    recipientHist.innerHTML += activityHtml;
                } else if (p.status === "Awaiting Verification") {
                    recipientActive.innerHTML += `
                        <div class="card">
                            <img src="${p.photo}" style="width:100%; border-radius:15px; margin-bottom:15px;">
                            <p>Verify parcel for <b>${p.receiver}</b></p>
                            <div style="display:flex; gap:12px;">
                                <button class="btn btn-primary" onclick="verifyParcel('${id}', true)">YES</button>
                                <button class="btn btn-danger" onclick="verifyParcel('${id}', false)">NO</button>
                            </div>
                        </div>`;
                } else if (p.status === "Verified") {
                    if (p.payment_status === 'Pending') {
                        recipientActive.innerHTML += `
                            <div class="card" style="border-color:var(--danger)">
                                <h3>Payment Due: ₱${p.amount}</h3>
                                <p style="font-size:0.8rem; margin-bottom:15px; color:var(--text-muted);">Key releases after internal wallet settlement.</p>
                                <button class="btn btn-primary" onclick="payWallet('${id}')">PAY ₱${p.amount} NOW</button>
                            </div>`;
                    } else {
                        recipientActive.innerHTML += `
                            <div class="card" style="border-color: var(--neon-green)">
                                <h3>Locker 0${p.locker} Access</h3>
                                <div id="qr-${id}" class="qr-box"></div>
                                <button class="btn btn-primary" onclick="generateQR('${id}', ${p.locker})">GENERATE QR</button>
                            </div>`;
                    }
                }
            }
        });
    });
}

// --- COURIER ACTIONS ---
window.setPayment = (type) => {
    selPayment = type;
    document.getElementById('btn-pre').style.borderColor = (type === 'Prepaid') ? 'var(--neon-green)' : 'var(--border)';
    document.getElementById('btn-pay').style.borderColor = (type === 'Pay Later') ? 'var(--neon-green)' : 'var(--border)';
    notify(`Billing set to: ${type}`);
};

window.previewPhoto = (input) => {
    if (input.files && input.files[0]) {
        const reader = new FileReader();
        reader.onload = (e) => {
            const img = document.getElementById("preview-img");
            img.src = e.target.result; img.style.display = "block";
        };
        reader.readAsDataURL(input.files[0]);
    }
};

window.proceedToGrid = () => {
    if(!document.getElementById("rec-name").value) return notify("Enter Name", "error");
    document.getElementById("drop-step-1").style.display = "none";
    document.getElementById("drop-step-2").style.display = "block";
};

window.backToStep1 = () => {
    document.getElementById("drop-step-1").style.display = "block";
    document.getElementById("drop-step-2").style.display = "none";
};

window.selectLocker = async (num) => {
    const file = document.getElementById("f-cam").files[0] || document.getElementById("f-gal").files[0];
    if(!file) return notify("Capture Evidence", "error");
    const amt = document.getElementById('amount-due').value || "0.00";
    
    toggleLoader(true, "ENERGIZING CLOUD...");
    try {
        const sPath = sRef(storage, `parcels/${Date.now()}`);
        const uploadSnap = await uploadBytes(sPath, file);
        const photoLink = await getDownloadURL(uploadSnap.ref);
        const secureToken = Math.random().toString(36).substring(2, 10).toUpperCase();

        // 1. Open Door & Trigger 15s Timer
        await update(ref(db, `system_control/locker_${num}`), { 
            lock_command: "UNLOCKED", 
            is_occupied: true,
            buzzer_alarm: false
        });
        startDoorTimer(num);

        await push(ref(db, "parcels"), {
            receiver: document.getElementById("rec-name").value,
            phone: document.getElementById("rec-phone").value,
            amount: amt,
            payment_type: selPayment,
            payment_status: (selPayment === 'Prepaid' ? 'Completed' : 'Pending'),
            locker: num, photo: photoLink, token: secureToken,
            status: "Awaiting Verification", timestamp: new Date().toLocaleString()
        });

        toggleLoader(false);
        // Store locker num in overlay for close function
        document.getElementById('opening-overlay').setAttribute('data-locker', num);
        document.getElementById('opening-overlay').style.display = 'flex';
    } catch (err) { 
        toggleLoader(false);
        notify("Cloud Sync Failed", "error"); 
    }
};

window.closeOpeningOverlay = () => {
    const num = document.getElementById('opening-overlay').getAttribute('data-locker');
    stopDoorAlarm(num);
    document.getElementById('opening-overlay').style.display = 'none';
    location.reload(); 
};

// --- RECIPIENT ACTIONS ---
window.payWallet = async (id) => {
    const snap = await get(ref(db, `parcels/${id}`));
    const p = snap.val();
    const cost = parseFloat(p.amount);

    if (walletBal >= cost) {
        toggleLoader(true, "DEBITING WALLET...");
        setTimeout(async () => {
            const userUID = auth.currentUser.uid;
            const newBal = walletBal - cost;

            // 1. UPDATE CLOUD WALLET (Fixes persistence)
            await set(ref(db, `user_wallets/${userUID}`), newBal);
            await update(ref(db, `parcels/${id}`), { payment_status: 'Completed' });

            runTransaction(ref(db, "system_stats/total_revenue"), (current) => (current || 0) + cost);

            document.getElementById('inv-id').innerText = id.substring(1, 8).toUpperCase();
            document.getElementById('inv-locker').innerText = `0${p.locker}`;
            document.getElementById('inv-amount').innerText = `₱${p.amount}`;
            document.getElementById('inv-date').innerText = new Date().toLocaleDateString();

            toggleLoader(false);
            document.getElementById('invoice-overlay').style.display = 'flex';
            notify("Wallet Payment Success!", "success");
        }, 1500);
    } else { notify("Insufficient Funds", "error"); }
};

window.closeInvoice = () => document.getElementById('invoice-overlay').style.display = 'none';

window.verifyParcel = (id, isMine) => {
    update(ref(db, `parcels/${id}`), { status: isMine ? "Verified" : "Rejected" });
    notify(isMine ? "Confirmed!" : "Rejected", isMine ? "success" : "error");
};

window.generateQR = async (id, lockerNum) => {
    try {
        const snapshot = await get(ref(db, `parcels/${id}`));
        const p = snapshot.val();
        const container = document.getElementById(`qr-${id}`);
        container.innerHTML = "";
        const secureString = `${id}|${p.token}|${lockerNum}`;
        new QRCode(container, { text: secureString, width: 160, height: 160, correctLevel: QRCode.CorrectLevel.H });
        
        // Trigger 15s Door timer for Recipient Pickup
        await update(ref(db, `system_control/locker_${lockerNum}`), { lock_command: "UNLOCKED" });
        startDoorTimer(lockerNum);
        
        notify("Locker Energized - Close Door within 15s", "success");
    } catch (e) { notify("Key Failure", "error"); }
};

// --- NAVIGATION & UTILS ---
window.showPane = (id) => {
    document.querySelectorAll(".pane").forEach(p => p.style.display = "none");
    document.getElementById(id).style.display = "block";
    document.querySelectorAll(".nav-item").forEach(n => n.classList.remove("active"));
    if (id === 'r-dashboard') document.getElementById('nav-rec').classList.add('active');
    if (id === 'r-history') document.getElementById('nav-his').classList.add('active');
    if (id === 'c-dashboard') document.getElementById('nav-dash').classList.add('active');
    if (id === 'c-drop-off') document.getElementById('nav-drop').classList.add('active');
};

window.toggleCourierHistory = () => {
    const el = document.getElementById('courier-history-card');
    el.style.display = (el.style.display === 'none') ? 'block' : 'none';
};

document.getElementById("logoutBtn").onclick = () => {
    signOut(auth).then(() => { localStorage.clear(); location.reload(); });
};