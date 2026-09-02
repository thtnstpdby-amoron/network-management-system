import { store } from '../core/store.js';
import { createWindow } from './windows.js';

function parsePingTimeMs(timeStr) {
    if (timeStr.includes('ms')) return parseFloat(timeStr);
    if (timeStr.includes('us')) return parseFloat(timeStr) / 1000;
    if (timeStr.includes('s')) return parseFloat(timeStr) * 1000;
    return 0;
}

function parseRawPingLine(line) {
    const replyMatch = line.match(/bytes from ([^\s:]+).*?time[=<]([\d.]+)\s*ms/i);
    if (replyMatch) {
        const ttlMatch = line.match(/ttl=(\d+)/i);
        return { status: 'ok', host: replyMatch[1], time: `${replyMatch[2]}ms`, ttl: ttlMatch ? ttlMatch[1] : undefined };
    }

    if (/destination host unreachable|request timeout|100% packet loss/i.test(line)) {
        return { status: 'timeout' };
    }

    const summaryMatch = line.match(/([\d.]+)%\s*packet loss/i);
    if (summaryMatch) {
        return { status: 'summary', 'packet-loss': summaryMatch[1] };
    }

    return { status: 'info' };
}

export function openPingWindow({ mode, routerId = null, deviceType = null, deviceId = null, initialTarget = null }) {
    const defaultIp = initialTarget || '8.8.8.8';
    const title =
    mode === 'router'
        ? store.routers.find(r => r.id === routerId)?.name
        : store.olts.find(o => o.id === deviceId)?.name;

    const { body } = createWindow({
        title: `Ping Tool - ${title}`,
        width: 450,
        height: 350,
        resizable: true,
        minWidth: 350,
        minHeight: 250,
        bodyClass: 'no-padding',
        mobileBehavior: 'sheet',
        onMinimizeInfo: () => ({ title: targetInput.value || 'Idle Ping', subtitle: `Ping from: ${routerName}` }),
        onClose: () => { if (isRunning) stopPing(); },
    });

    body.innerHTML = `
        <div class="ping-toolbar">
            <input type="text" class="input-field ping-target w-fill" placeholder="Target IP" value="${defaultIp}">
            <button class="btn btn-primary btn-start">Start</button>
            <button class="btn btn-muted btn-stop" disabled style="opacity:0.5;">Stop</button>
        </div>
        <div class="ping-stats">
            <span class="stat-status">Status: Idle</span>
            <span class="stat-loss">Loss: 0%</span>
            <span class="stat-avg">Avg: 0ms</span>
        </div>
        <div class="ping-log"></div>
    `;

    const targetInput = body.querySelector('.ping-target');
    const btnStart = body.querySelector('.btn-start');
    const btnStop = body.querySelector('.btn-stop');
    const logEl = body.querySelector('.ping-log');
    const statusEl = body.querySelector('.stat-status');
    const lossEl = body.querySelector('.stat-loss');
    const avgEl = body.querySelector('.stat-avg');

    let isRunning = false;
    let currentTarget = null;
    let receivedCount = 0;
    let sumTime = 0;

    const handlePingPacket = (rawPkt) => {
        if (!rawPkt) return;

        let pkt = rawPkt;
        if (mode !== 'router') {
            if (rawPkt.status === 'finished') {
                pkt = { status: 'summary' };
            } else if (typeof rawPkt.line === 'string') {
                pkt = parseRawPingLine(rawPkt.line);
            } else {
                return;
            }
        }

        statusEl.textContent = `Status: ${pkt.status || (pkt.time ? 'ok' : 'waiting...')}`;
        if (pkt['packet-loss'] !== undefined) lossEl.textContent = `Loss: ${pkt['packet-loss']}%`;

        if (pkt.time) {
            receivedCount++;
            sumTime += parsePingTimeMs(pkt.time);
            avgEl.textContent = `Avg: ${Math.round(sumTime / receivedCount)}ms`;
        }

        let rowHtml = '';
        if (pkt.status === 'timeout') {
            rowHtml = `
                <div class="ping-row ping-row-timeout">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="flex-shrink:0"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="8" x2="12" y2="12"></line><line x1="12" y1="16" x2="12.01" y2="16"></line></svg>
                    <span>Request timed out.</span>
                </div>`;
        } else if (pkt.time) {
            const timeIsSlow = pkt.time.includes('s') && !pkt.time.includes('ms') && !pkt.time.includes('us');
            rowHtml = `
                <div class="ping-row ping-row-reply">
                    <span class="ping-size">${pkt.size || '56'} B</span>
                    <span class="ping-host">from ${pkt.host || currentTarget}</span>
                    <span class="ping-ttl">ttl=${pkt.ttl || '64'}</span>
                    <span class="ping-time ${timeIsSlow ? 'is-slow' : 'is-fast'}">${pkt.time}</span>
                </div>`;
        } else if (pkt.status === 'summary') {
            rowHtml = pkt['packet-loss'] !== undefined
                ? `<div class="ping-row-summary">Packet loss: ${pkt['packet-loss']}%</div>`
                : '';
        } else if (pkt.status === 'info') {
            rowHtml = '';
        } else if (pkt.status && pkt.status !== 'ok') {
            rowHtml = `<div class="ping-row ping-row-timeout"><span>Reply from ${currentTarget}: ${pkt.status}</span></div>`;
        }

        if (rowHtml) {
            logEl.insertAdjacentHTML('beforeend', rowHtml);
            logEl.scrollTop = logEl.scrollHeight;
        }
    };

    function startPing() {
        if (!targetInput.value) return;
        isRunning = true;
        currentTarget = targetInput.value;

        btnStart.disabled = true; btnStart.style.opacity = '0.5';
        btnStop.disabled = false; btnStop.style.opacity = '1';
        targetInput.disabled = true;

        receivedCount = 0; sumTime = 0;
        logEl.innerHTML = `<div class="ping-row-info">Pinging ${currentTarget} with 56 bytes of data...</div>`;

        (store.pingHandlers[currentTarget] = store.pingHandlers[currentTarget] || []).push(handlePingPacket);
        if (mode === 'router') {
            store.startPing(routerId, currentTarget);
        } else {
            store.startDevicePing(deviceType, deviceId);
        }
    }

    function stopPing() {
        isRunning = false;
        btnStart.disabled = false; btnStart.style.opacity = '1';
        btnStop.disabled = true; btnStop.style.opacity = '0.5';
        targetInput.disabled = false;
        statusEl.textContent = 'Status: Stopped';

        if (receivedCount > 0) {
            const avg = Math.round(sumTime / receivedCount);
            logEl.insertAdjacentHTML('beforeend', `<div class="ping-row-summary">Ping complete. Average round trip: ${avg}ms</div>`);
            logEl.scrollTop = logEl.scrollHeight;
        }

        if (currentTarget && store.pingHandlers[currentTarget]) {
            store.pingHandlers[currentTarget] = store.pingHandlers[currentTarget].filter(h => h !== handlePingPacket);

            if (store.pingHandlers[currentTarget].length === 0) if (mode === 'router') { store.stopPing(routerId, currentTarget); } else { store.stopDevicePing(deviceType, deviceId); }
        }
    }

    btnStart.onclick = startPing;
    btnStop.onclick = stopPing;

    if (initialTarget) setTimeout(startPing, 50);
}
