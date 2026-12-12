let _mpRooms = [];
let _mpNodes = [];

let _mpCurrentRoom = '';
let _mpEditingId = null;
let _mpEventBoxes = [];
let _mpCurrentEventBoxId = null;
const MP_NODE_PAGE_SIZE = 40;
let _mpNodeLoadedCount = 0;
let _mpNodeHasMore = true;
let _mpNodeLoadingMore = false;
let _mpNodeScrollListenerBound = false;
// 节点列表请求序号：切房间或重新打开时递增，旧请求晚到的结果直接丢弃
let _mpNodeRequestSeq = 0;
let _mpCompressRunning = false;
let _mpShowNodeIds = false;
let _mpEventBoxesExpanded = false;
let _mpToolsExpanded = false;

function mpEsc(s) {
    return String(s == null ? '' : s)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function mpMsg(text, type) {
    const el = document.getElementById('mp-msg');
    if (!el) return;
    if (!text) {
        el.innerHTML = '';
        return;
    }
    const color = type === 'error' ? '#dc2626' : '#059669';
    el.innerHTML = '<div style=\"padding:10px 12px;border-radius:8px;background:#fff;border:1px solid ' + color + ';color:' + color + ';margin-bottom:12px;\">' + mpEsc(text) + '</div>';
}

// 统一的 JSON 请求：非 2xx、返回不是 JSON、或返回 {error} 都抛出带原因的错误。
// 以前直接 resp.json()，后端 500 返回纯文本时只能看到 Unexpected token 这种解析错误。
async function mpFetchJson(url, options) {
    const resp = await fetch(url, options);
    const text = await resp.text();
    let data = null;
    try {
        data = text ? JSON.parse(text) : {};
    } catch (e) {
        data = null;
    }
    if (!resp.ok) {
        const detail = (data && (data.error || data.message)) || text.slice(0, 160).trim() || resp.statusText || '';
        throw new Error('HTTP ' + resp.status + (detail ? '：' + detail : ''));
    }
    if (data === null) throw new Error('接口返回不是 JSON：' + text.slice(0, 160));
    if (data.error || data.status === 'error') throw new Error(data.error || data.message || '未知错误');
    return data;
}

function mpRoomMeta(roomId) {
    return _mpRooms.find(r => r.room === roomId) || {room: roomId, label: roomId || '全部房间', description: '', color: '#64748b', count: 0};
}

function mpDateTimeLocalValue(value) {
    if (!value) return '';
    const text = String(value);
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(text)) return text.slice(0, 16);
    const d = new Date(text);
    if (Number.isNaN(d.getTime())) return '';
    const pad = n => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + 'T' + pad(d.getHours()) + ':' + pad(d.getMinutes());
}

function mpPinnedText(value) {
    if (!value) return '';
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return '';
    const diff = d.getTime() - Date.now();
    if (diff <= 0) return '📌 已过期';
    const days = Math.max(1, Math.ceil(diff / 86400000));
    return '📌 便利贴剩余 ' + days + ' 天';
}

function renderMemoryPalaceEventBoxCollapseState() {
    const body = document.getElementById('mpEventBoxBody');
    const btn = document.getElementById('mpToggleEventBoxesBtn');
    if (body) body.style.display = _mpEventBoxesExpanded ? 'block' : 'none';
    if (btn) btn.textContent = _mpEventBoxesExpanded ? '收起事件盒' : '展开事件盒';
}

function toggleMemoryPalaceEventBoxes() {
    _mpEventBoxesExpanded = !_mpEventBoxesExpanded;
    renderMemoryPalaceEventBoxCollapseState();
    if (_mpEventBoxesExpanded && !_mpEventBoxes.length) {
        loadMemoryPalaceEventBoxes();
    }
}

function closeMemoryPalaceEventBoxDetail() {
    _mpCurrentEventBoxId = null;
    renderMemoryPalaceEventBoxes();
    const detailEl = document.getElementById('mpEventBoxDetail');
    if (detailEl) detailEl.innerHTML = '<div style="color:var(--text-muted);padding:16px;border:1px dashed var(--border-color);border-radius:10px;">选择一个事件盒查看详情。</div>';
}


async function loadMemoryPalace() {
    const root = document.getElementById('section-memory-palace');
    if (!root) return;

    // 本次加载的序号。加载期间切了房间，这次返回的节点就过期了，直接丢弃。
    const seq = ++_mpNodeRequestSeq;
    // 加载期间挡住滚动翻页，避免往旧列表追加一页后又被新列表覆盖或重复
    _mpNodeLoadingMore = true;
    try {
        mpMsg('');
        clearDigestPreviewArea();
        clearCheckupPreviewArea();

        // 合并请求：一次拿房间 + 第一页节点
        const params = new URLSearchParams();
        params.set('limit', String(MP_NODE_PAGE_SIZE));
        if (_mpCurrentRoom) params.set('room', _mpCurrentRoom);
        const data = await mpFetchJson('/api/memory-palace/rooms-with-nodes?' + params.toString());

        // 房间计数和当前选中哪个房间无关，总是更新
        _mpRooms = data.rooms || [];
        renderMemoryPalaceRooms();
        renderMemoryPalaceEventBoxCollapseState();
        renderMemoryPalaceToolsState();

        if (seq === _mpNodeRequestSeq) {
            const nodes = data.nodes || [];
            _mpNodes = nodes;
            _mpNodeLoadedCount = nodes.length;
            _mpNodeHasMore = nodes.length >= MP_NODE_PAGE_SIZE;
            _mpNodeLoadingMore = false;

            const nodeList = document.getElementById('mpNodeList');
            if (nodeList) {
                if (!nodes.length) {
                    nodeList.innerHTML = '<div class="card" style="padding:24px;color:var(--text-muted);text-align:center;">这个房间还没有记忆。可以点"新增记忆"手动放一条进去。</div>';
                } else {
                    nodeList.innerHTML = '';
                    ensureMemoryPalaceNodeScrollListener();
                    appendMemoryPalaceNodeBatch(0, nodes);
                    renderMemoryPalaceNodeLoadMoreHint();
                }
            }
            updateMemoryPalaceRoomTitle();
        }

        if (_mpEventBoxesExpanded) {
            await loadMemoryPalaceEventBoxes();
        }
    } catch (e) {
        mpMsg('加载记忆宫殿失败：' + e.message, 'error');
        const roomsEl = document.getElementById('mpRooms');
        if (roomsEl) roomsEl.innerHTML = '<div style="color:var(--text-muted);">加载失败</div>';
    } finally {
        if (seq === _mpNodeRequestSeq) _mpNodeLoadingMore = false;
    }
}

function renderMemoryPalaceRooms() {
    const el = document.getElementById('mpRooms');
    if (!el) return;
    const total = _mpRooms.reduce((sum, r) => sum + Number(r.count || 0), 0);
    const cards = [];

    cards.push(mpRoomCardHtml({
        room: '',
        label: '全部房间',
        description: '查看所有记忆节点',
        color: '#334155',
        count: total
    }));

    _mpRooms.forEach(room => cards.push(mpRoomCardHtml(room)));
    el.innerHTML = cards.join('');
    updateMemoryPalaceRoomTitle();
}

function mpRoomCardHtml(room) {
    const active = (_mpCurrentRoom || '') === (room.room || '');
    const color = room.color || '#64748b';
    const roomId = room.room || '';
    return '<div class=\"mp-room-card\" data-room=\"' + mpEsc(roomId) + '\" ' +
        'style=\"cursor:pointer;min-height:112px;border-radius:18px;padding:16px;border:2px solid ' + (active ? color : 'transparent') + ';background:linear-gradient(135deg,' + color + '22,#ffffff);box-shadow:0 4px 14px rgba(15,23,42,0.08);\">' +
        '<div style=\"display:flex;justify-content:space-between;align-items:flex-start;gap:8px;\">' +
            '<div style=\"font-size:18px;font-weight:800;color:' + color + ';\">' + mpEsc(room.label) + '</div>' +
            '<div style=\"min-width:32px;height:32px;border-radius:999px;background:' + color + ';color:white;display:flex;align-items:center;justify-content:center;font-weight:700;\">' + Number(room.count || 0) + '</div>' +
        '</div>' +
        '<div style=\"margin-top:10px;color:var(--text-muted);font-size:13px;line-height:1.45;\">' + mpEsc(room.description || '') + '</div>' +
    '</div>';
}

async function selectMemoryPalaceRoom(room) {
    _mpCurrentRoom = room || '';
    closeMemoryPalaceEditor();
    renderMemoryPalaceRooms();
    await loadMemoryPalaceNodes(_mpCurrentRoom);
}

function currentMemoryPalaceRoomTitleText() {
    const room = mpRoomMeta(_mpCurrentRoom);
    const label = _mpCurrentRoom ? (room.label + (room.description ? ' · ' + room.description : '')) : '全部房间';
    return label + (_mpToolsExpanded ? ' ▴' : ' ▾');
}

function updateMemoryPalaceRoomTitle() {
    const el = document.getElementById('mpCurrentRoomTitle');
    if (!el) return;
    el.textContent = currentMemoryPalaceRoomTitleText();
}

function renderMemoryPalaceToolsState() {
    document.querySelectorAll('.mp-advanced-action').forEach(el => {
        el.style.display = _mpToolsExpanded ? '' : 'none';
    });
    const debugCard = document.getElementById('mpRecallDebugCard');
    if (debugCard) debugCard.style.display = _mpToolsExpanded ? '' : 'none';
    updateMemoryPalaceRoomTitle();
}

function toggleMemoryPalaceTools() {
    _mpToolsExpanded = !_mpToolsExpanded;
    renderMemoryPalaceToolsState();
}

function toggleMemoryPalaceVectorMenu(event) {
    if (event) { event.preventDefault(); event.stopPropagation(); }
    var menu = document.getElementById("mpVectorMaintenanceMenu");
    if (!menu) return;
    if (menu.parentNode !== document.body) {
        document.body.appendChild(menu);
    }
    bindMemoryPalaceVectorMenuStops();
    var showing = (menu.style.display === "none" || !menu.style.display);
    if (showing) {
        var btn = document.getElementById("mpVectorMaintenanceBtn");
        if (btn) {
            var rect = btn.getBoundingClientRect();
            var scrollTop = window.pageYOffset || document.documentElement.scrollTop;
            var scrollLeft = window.pageXOffset || document.documentElement.scrollLeft;
            menu.style.position = "absolute";
            var menuWidth = 160;
            var leftPos = rect.right + scrollLeft - menuWidth;
            menu.style.top = (rect.bottom + scrollTop + 8) + "px";
            menu.style.left = Math.max(8, leftPos) + "px";
            menu.style.right = "auto";
        }
    }
    menu.style.display = showing ? "block" : "none";
}

function closeMemoryPalaceVectorMenu() {
    const menu = document.getElementById('mpVectorMaintenanceMenu');
    if (menu) menu.style.display = 'none';
}

function bindMemoryPalaceVectorMenuStops() {
    const menu = document.getElementById('mpVectorMaintenanceMenu');
    if (!menu || menu.dataset.mpBound === '1') return;
    menu.dataset.mpBound = '1';
    ['click','pointerdown','touchstart'].forEach(t => menu.addEventListener(t, e => e.stopPropagation()));
}

function handleMemoryPalaceVectorMenuOutside(event) {
    var wrap = document.getElementById('mpVectorMaintenanceWrap');
    var menu = document.getElementById('mpVectorMaintenanceMenu');
    if (wrap && wrap.contains(event.target)) return;
    if (menu && menu.contains(event.target)) return;
    closeMemoryPalaceVectorMenu();
}

document.addEventListener('click', handleMemoryPalaceVectorMenuOutside);

async function loadMemoryPalaceNodes(room) {
    const el = document.getElementById('mpNodeList');
    if (el) el.innerHTML = '<div style="color:var(--text-muted);padding:16px;">加载中...</div>';

    _mpNodes = [];
    _mpNodeLoadedCount = 0;
    _mpNodeHasMore = true;
    _mpNodeLoadingMore = false;

    try {
        await fetchNextMemoryPalaceNodePage(true);
        updateMemoryPalaceRoomTitle();
    } catch (e) {
        mpMsg('加载记忆节点失败：' + e.message, 'error');
        if (el) el.innerHTML = '<div style="color:var(--text-muted);padding:16px;">加载失败</div>';
    }
}

async function fetchNextMemoryPalaceNodePage(reset) {
    if (!reset && (_mpNodeLoadingMore || !_mpNodeHasMore)) return;
    // 切房间（reset）开一个新序号；在这之前发出、之后才返回的请求一律丢弃
    if (reset) _mpNodeRequestSeq++;
    const seq = _mpNodeRequestSeq;

    _mpNodeLoadingMore = true;
    const params = new URLSearchParams();
    params.set('limit', String(MP_NODE_PAGE_SIZE));
    params.set('offset', String(reset ? 0 : _mpNodeLoadedCount));
    params.set('archived', 'false');
    if (_mpCurrentRoom) params.set('room', _mpCurrentRoom);

    try {
        let data;
        try {
            data = await mpFetchJson('/api/memory-palace/nodes?' + params.toString());
        } catch (e) {
            if (seq !== _mpNodeRequestSeq) return;  // 过期请求的报错不提示
            throw e;
        }
        if (seq !== _mpNodeRequestSeq) return;
        const nodes = data.nodes || [];
        if (reset) {
            _mpNodes = nodes;
            _mpNodeLoadedCount = nodes.length;
            renderMemoryPalaceNodes();
        } else {
            const startIndex = _mpNodes.length;
            _mpNodes = _mpNodes.concat(nodes);
            _mpNodeLoadedCount += nodes.length;
            appendMemoryPalaceNodeBatch(startIndex, nodes);
        }
        _mpNodeHasMore = nodes.length >= MP_NODE_PAGE_SIZE;
        // 先结束“加载中”再画底部提示，否则提示会一直停在“正在加载更多记忆...”
        _mpNodeLoadingMore = false;
        renderMemoryPalaceNodeLoadMoreHint();
    } finally {
        if (seq === _mpNodeRequestSeq) _mpNodeLoadingMore = false;
    }
}

function memoryPalaceNodeCardHtml(node, index) {
    const room = mpRoomMeta(node.room);
    const color = room.color || '#64748b';
    const tags = node.tags ? String(node.tags).split(/[、,，\n]/).map(t => t.trim()).filter(Boolean) : [];
    const pinnedText = mpPinnedText(node.pinned_until);
    const nodeShortId = String(index + 1).padStart(2, '0');
    const idBadge = _mpShowNodeIds ? ' <code title="绑定时可输入 #' + nodeShortId + '" style="font-weight:700;color:#e75480;margin-left:8px;font-size:12px;background:#fff1f5;border:1px solid #f9a8d4;border-radius:6px;padding:2px 6px;vertical-align:middle;user-select:text;">#' + nodeShortId + '</code>' : '';
    return '<div class="card mp-node-card" data-id="' + mpEsc(node.id) + '" style="padding:16px;border-top:4px solid ' + color + ';">' +
        '<div style="display:flex;justify-content:space-between;gap:10px;margin-bottom:10px;">' +
            '<div>' +
                '<div style="font-weight:800;color:' + color + ';">' + mpEsc(room.label || node.room) + idBadge + '</div>' +
                '<div style="font-size:12px;color:var(--text-muted);margin-top:2px;">importance ' + mpEsc(node.importance || 5) + ' · ' + mpEsc(node.mood || 'neutral') + (pinnedText ? ' · ' + mpEsc(pinnedText) : '') + '</div>' +
            '</div>' +
            '<div style="display:flex;gap:6px;align-items:flex-start;">' +
                '<button class="mp-add-node-current-box" data-id="' + mpEsc(node.id) + '" style="padding:4px 8px;border:1px solid var(--border-color);border-radius:6px;background:#fff;cursor:pointer;font-size:12px;">入盒</button>' +
                '<button class="mp-manual-bind-node" data-id="' + mpEsc(node.id) + '" style="padding:4px 8px;border:1px solid var(--border-color);border-radius:6px;background:#fff;cursor:pointer;font-size:12px;">绑定</button>' +
                '<button class="mp-edit-node" data-id="' + mpEsc(node.id) + '" style="padding:4px 8px;border:1px solid var(--border-color);border-radius:6px;background:#fff;cursor:pointer;font-size:12px;">编辑</button>' +
                '<button class="mp-delete-node" data-id="' + mpEsc(node.id) + '" style="padding:4px 8px;border:1px solid #dc2626;color:#dc2626;border-radius:6px;background:#fff;cursor:pointer;font-size:12px;">删除</button>' +
            '</div>' +
        '</div>' +
        '<div style="white-space:pre-wrap;line-height:1.65;font-size:14px;">' + mpEsc(node.content || '') + '</div>' +
        (tags.length ? '<div style="margin-top:12px;display:flex;gap:6px;flex-wrap:wrap;">' + tags.map(t => '<span style="font-size:12px;padding:3px 8px;border-radius:999px;background:' + color + '18;color:' + color + ';">#' + mpEsc(t) + '</span>').join('') + '</div>' : '') +
        '<div style="margin-top:10px;font-size:12px;color:var(--text-muted);">记忆日期：' + mpEsc(node.date || (node.created_at || '').slice(0, 10)) + ' · 入库：' + mpEsc((node.created_at || '').slice(0, 19).replace('T', ' ')) + (node.access_count ? ' · 访问 ' + node.access_count : '') + '</div>' +
        '<div class="mp-inline-editor" data-id="' + mpEsc(node.id) + '" style="display:none;margin-top:14px;padding-top:14px;border-top:1px dashed var(--border-color);"></div>' +
    '</div>';
}

function appendMemoryPalaceNodeBatch(startIndex, nodes) {
    const el = document.getElementById('mpNodeList');
    if (!el || !nodes || !nodes.length) return;
    const oldHint = document.getElementById('mpNodeLoadMoreHint');
    if (oldHint) oldHint.remove();
    const html = nodes.map((node, offset) => memoryPalaceNodeCardHtml(node, startIndex + offset)).join('');
    el.insertAdjacentHTML('beforeend', html);
}

function renderMemoryPalaceNodeLoadMoreHint() {
    const el = document.getElementById('mpNodeList');
    if (!el) return;
    const old = document.getElementById('mpNodeLoadMoreHint');
    if (old) old.remove();
    if (!_mpNodes.length) return;
    const hint = document.createElement('div');
    hint.id = 'mpNodeLoadMoreHint';
    hint.className = 'card';
    hint.style.cssText = 'grid-column:1/-1;padding:14px;text-align:center;color:var(--text-muted);border-style:dashed;';
    if (_mpNodeLoadingMore) {
        hint.textContent = '正在加载更多记忆...';
    } else if (_mpNodeHasMore) {
        hint.textContent = '已显示 ' + _mpNodes.length + ' 条，继续向下滚动加载更多...';
    } else {
        hint.textContent = '已显示全部 ' + _mpNodes.length + ' 条记忆。';
    }
    el.appendChild(hint);
}

function maybeAppendMemoryPalaceNodeBatch() {
    if (_mpNodeLoadingMore || !_mpNodeHasMore) return;
    const section = document.getElementById('section-memory-palace');
    if (section && section.classList && !section.classList.contains('active')) return;
    const distance = document.documentElement.scrollHeight - (window.scrollY + window.innerHeight);
    if (distance < 700) fetchNextMemoryPalaceNodePage(false).catch(e => mpMsg('加载更多记忆失败：' + e.message, 'error'));
}

function ensureMemoryPalaceNodeScrollListener() {
    if (_mpNodeScrollListenerBound) return;
    _mpNodeScrollListenerBound = true;
    window.addEventListener('scroll', function() {
        window.requestAnimationFrame(maybeAppendMemoryPalaceNodeBatch);
    }, {passive: true});
}

function renderMemoryPalaceNodes() {
    const el = document.getElementById('mpNodeList');
    if (!el) return;
    if (!_mpNodes.length) {
        el.innerHTML = '<div class="card" style="padding:24px;color:var(--text-muted);text-align:center;">这个房间还没有记忆。可以点“新增记忆”手动放一条进去。</div>';
        return;
    }
    el.innerHTML = '';
    ensureMemoryPalaceNodeScrollListener();
    appendMemoryPalaceNodeBatch(0, _mpNodes);
    renderMemoryPalaceNodeLoadMoreHint();
}



let _digestPreviewActions = [];

let _digestRunning = false;
async function runCognitiveDigestion() {
    if (_digestRunning) return;
    _digestRunning = true;
    try {
        mpMsg('认知消化预览中（需要调用 LLM，可能较慢）...');
        const resp = await fetch('/api/memory-palace/digest/preview', {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({})});
        const data = await resp.json();
        if (data.status === 'error') throw new Error(data.error || '消化失败');
        if (data.status === 'empty') { mpMsg('没有待消化的内容'); return; }
        if (data.status === 'no_actions') {
            var raw = (data.raw_preview || '').trim();
            mpMsg((data.message || '没有解析出需要执行的动作') + (raw ? '：' + raw : ''));
            return;
        }
        if (data.status === 'parse_empty') { mpMsg((data.message || 'LLM 返回了内容，但没有解析出有效动作') + (data.raw_preview ? '：' + data.raw_preview : ''), 'error'); return; }
        _digestPreviewActions = data.actions || [];
        mpMsg('');
        if (_digestPreviewActions.length === 0) {
            var raw2 = (data.raw_preview || '').trim();
            mpMsg('没有解析出需要执行的动作' + (raw2 ? '：' + raw2 : ''));
            return;
        }
        renderDigestPreview(_digestPreviewActions);
    } catch (e) { mpMsg('认知消化预览失败：' + e.message, 'error'); } finally { _digestRunning = false; }
}

function clearDigestPreviewArea() {
    const preview = document.getElementById('mpDigestPreview');
    if (preview) { preview.style.display = 'none'; preview.innerHTML = ''; }
}

function renderDigestPreview(actions) {
    const el = document.getElementById('mpDigestPreview') || document.getElementById('mpNodeList');
    if (!el) return;
    el.style.display = 'block';
    const ACTION_LABELS = {
        resolve: '化解 -> 卧室', deepen: '加深创伤', fade: '淡忘',
        fulfill: '期盼实现 -> 卧室', disappoint: '期盼落空 -> 阁楼',
        internalize: '内化 -> 自我房间', synthesize_user: '整合用户认知',
        self_insight: '自我领悟', self_confuse: '新困惑 -> 阁楼'
    };
    var html = '<div style="padding:16px;"><h3 style="margin:0 0 12px;">认知消化预览</h3>';
    html += '<p style="color:var(--text-muted);font-size:13px;margin-bottom:16px;">以下是角色审视后的判断，勾选要执行的动作：</p>';
    for (var i = 0; i < actions.length; i++) {
        var a = actions[i];
        var label = ACTION_LABELS[a.action] || a.action;
        var room = a.source_room || '';
        html += '<label style="display:block;margin:8px 0;padding:12px;border:1px solid var(--border);border-radius:8px;cursor:pointer;">';
        html += '<input type="checkbox" class="digest-preview-check" value="' + i + '" checked> ';
        html += '<b>' + label + '</b>';
        if (room) html += ' <span style="color:var(--text-muted);font-size:12px;">[' + room + ']</span>';
        html += '<div style="margin-top:6px;font-size:13px;color:var(--text-muted);">原文：' + ((a.source_content || '').substring(0, 100) || '?') + '</div>';
        if (a.reflection) html += '<div style="margin-top:4px;font-size:13px;">→ ' + a.reflection + '</div>';
        if (a.insight) html += '<div style="margin-top:4px;font-size:13px;color:var(--primary);">💡 ' + a.insight + '</div>';
        if (a.category) html += '<div style="margin-top:4px;font-size:12px;color:var(--text-muted);">分类：' + a.category + '</div>';
        html += '</label>';
    }
    html += '<div style="display:flex;gap:8px;justify-content:flex-end;margin-top:16px;">';
    html += '<button class="btn btn-sm" onclick="toggleDigestChecks(false)">全不选</button>';
    html += '<button class="btn btn-sm" onclick="toggleDigestChecks(true)">全选</button>';
    html += '<button class="btn btn-sm" onclick="cancelDigestPreview()">取消</button>';
    html += '<button class="btn btn-primary btn-sm" onclick="confirmDigest()">确认执行</button>';
    html += '</div></div>';
    el.innerHTML = html;
}

function toggleDigestChecks(checked) {
    document.querySelectorAll('.digest-preview-check').forEach(function(cb) { cb.checked = checked; });
}

function cancelDigestPreview() {
    _digestPreviewActions = [];
    clearDigestPreviewArea();
}

let _digestConfirmRunning = false;
async function confirmDigest() {
    if (_digestConfirmRunning) return;
    _digestConfirmRunning = true;
    var checks = document.querySelectorAll('.digest-preview-check:checked');
    var selected = [];
    checks.forEach(function(cb) {
        var idx = parseInt(cb.value);
        if (_digestPreviewActions[idx]) selected.push(_digestPreviewActions[idx]);
    });
    if (!selected.length) { _digestConfirmRunning = false; mpMsg('没有选中任何动作'); return; }
    try {
        mpMsg('正在执行 ' + selected.length + ' 个消化动作...');
        var resp = await fetch('/api/memory-palace/digest/confirm', {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({actions: selected})});
        var data = await resp.json();
        if (data.status === 'error') throw new Error(data.error || '执行失败');
        var parts = [];
        if (data.resolved && data.resolved.length) parts.push('化解' + data.resolved.length + '条');
        if (data.deepened && data.deepened.length) parts.push('加深' + data.deepened.length + '条');
        if (data.faded && data.faded.length) parts.push('淡忘' + data.faded.length + '条');
        if (data.fulfilled && data.fulfilled.length) parts.push('期盼实现' + data.fulfilled.length + '条');
        if (data.disappointed && data.disappointed.length) parts.push('期盼落空' + data.disappointed.length + '条');
        if (data.internalized && data.internalized.length) parts.push('内化' + data.internalized.length + '条');
        if (data.synthesized_user && data.synthesized_user.length) parts.push('整合用户认知' + data.synthesized_user.length + '条');
        if (data.self_insights && data.self_insights.length) parts.push('自我领悟' + data.self_insights.length + '条');
        if (data.self_confused && data.self_confused.length) parts.push('新困惑' + data.self_confused.length + '条');
        mpMsg('认知消化完成：' + (parts.length ? parts.join('，') : '无变化'));
        _digestPreviewActions = [];
        await loadMemoryPalace();
    } catch (e) { mpMsg('认知消化执行失败：' + e.message, 'error'); } finally { _digestConfirmRunning = false; }
}


// ---------- 事件盒体检 ----------
// 预览：后端挑最多 6 个未封盒、压缩 0~1 次的盒子，整批一次发给模型，可以跨盒挪动、跨盒组新盒。
// 每一处挪动单独勾选。执行时这批盒子都会打健康标记（包括没勾的）。
let _mpCheckup = null;
let _mpCheckupRunning = false;

function clearCheckupPreviewArea() {
    const el = document.getElementById('mpCheckupPreview');
    if (el) { el.style.display = 'none'; el.innerHTML = ''; }
    _mpCheckup = null;
}

async function runEventBoxCheckup() {
    if (_mpCheckupRunning) return;
    _mpCheckupRunning = true;
    try {
        clearDigestPreviewArea();
        clearCheckupPreviewArea();
        mpMsg('事件盒体检中（整批盒子一起交给模型，可能要等一会儿）...');
        const data = await mpFetchJson('/api/memory-palace/event-boxes/checkup/preview', {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({})});
        if (data.status === 'empty') { mpMsg(data.message || '没有需要体检的事件盒'); return; }
        _mpCheckup = data;
        if (data.status === 'error') {
            mpMsg('事件盒体检失败：' + (data.error || '未知错误'), 'error');
        } else {
            const n = (data.moves || []).length;
            const renames = (data.boxes || []).filter(x => x.suggested_name).length;
            const sc = Number(data.single_candidates || 0);
            mpMsg('体检完成：检查 ' + (data.boxes || []).length + ' 个盒子' + (sc ? ' + ' + sc + ' 条散落记忆' : '') + '，建议挪动 ' + n + ' 条记忆' + (renames ? '，改名 ' + renames + ' 个' : ''));
        }
        renderEventBoxCheckupPreview();
    } catch (e) {
        mpMsg('事件盒体检失败：' + e.message, 'error');
    } finally {
        _mpCheckupRunning = false;
    }
}

function mpCheckupNodeText(n) {
    const text = String(n.content || '');
    const date = n.date ? '<span style="color:var(--text-muted);font-size:12px;margin-right:6px;">' + mpEsc(n.date) + '</span>' : '';
    const arch = n.archived ? '<span style="font-size:11px;padding:1px 6px;border-radius:999px;background:#f1f5f9;color:#64748b;margin-right:6px;">已归档</span>' : '';
    const novec = n.no_vector ? '<span style="font-size:11px;padding:1px 6px;border-radius:999px;background:#fef3c7;color:#92400e;margin-right:6px;">无向量</span>' : '';
    return date + arch + novec + mpEsc(text.length > 120 ? text.slice(0, 120) + '…' : text);
}

// 一条挪动在预览里可能出现两次（来源盒的「移出」和目标盒的「挪进」），两个勾选框联动
function mpCheckupMoveLine(n, note) {
    const idx = Number(n.move_index);
    return '<label style="display:flex;gap:6px;align-items:flex-start;font-size:13px;line-height:1.6;padding:3px 0;cursor:pointer;">' +
        '<input type="checkbox" class="mp-checkup-move" data-move="' + idx + '" checked onchange="mpCheckupSyncMove(this)" style="margin-top:4px;">' +
        '<span>' + mpCheckupNodeText(n) + (note ? ' <span style="color:#0e7490;font-size:12px;">' + mpEsc(note) + '</span>' : '') + '</span></label>';
}

function mpCheckupSyncMove(cb) {
    document.querySelectorAll('.mp-checkup-move[data-move="' + cb.dataset.move + '"]').forEach(x => { x.checked = cb.checked; });
}

function mpCheckupSection(title, color, inner) {
    if (!inner) return '';
    return '<div style="margin-top:10px;padding:8px 10px;border-left:3px solid ' + color + ';background:#fafafa;border-radius:6px;">' +
        '<div style="font-size:12px;font-weight:700;color:' + color + ';margin-bottom:4px;">' + title + '</div>' + inner + '</div>';
}

function renderEventBoxCheckupPreview() {
    const el = document.getElementById('mpCheckupPreview');
    if (!el || !_mpCheckup) return;
    const data = _mpCheckup;
    el.style.display = 'block';
    const inputStyle = 'width:100%;box-sizing:border-box;margin:2px 0 6px;padding:5px 8px;border:1px solid var(--border-color);border-radius:6px;font-size:13px;';
    let html = '<div style="padding:16px;border:1px solid var(--border-color);border-radius:12px;background:#fff;">' +
        '<h3 style="margin:0 0 6px;">事件盒体检预览</h3>';
    if (data.status === 'error') {
        html += '<div style="color:#dc2626;font-size:13px;">体检失败：' + mpEsc(data.error || '未知错误') + '</div>' +
            (data.raw ? '<details style="margin-top:6px;"><summary style="cursor:pointer;font-size:12px;color:var(--text-muted);">模型返回原文</summary><pre style="white-space:pre-wrap;font-size:12px;max-height:240px;overflow:auto;">' + mpEsc(data.raw) + '</pre></details>' : '') +
            '<div style="font-size:12px;color:var(--text-muted);margin-top:8px;">这批盒子：' + mpEsc((data.boxes || []).map(x => '「' + x.box_name + '」').join('、')) + '</div>' +
            '<div style="display:flex;justify-content:flex-end;margin-top:12px;"><button class="btn btn-sm" onclick="clearCheckupPreviewArea()">关闭</button></div></div>';
        el.innerHTML = html;
        return;
    }
    html += '<p style="color:var(--text-muted);font-size:13px;margin:0 0 10px;">每一处挪动都能单独取消勾选，盒名可以直接改。这批盒子执行后都会记为已检查（包括没勾的），成员变化前不会再被挑中。移出了已归档记忆的盒子会自动重写总结。</p>';
    if (data.reason) html += '<div style="font-size:13px;margin-bottom:6px;white-space:pre-wrap;line-height:1.7;">' + mpEsc(data.reason) + '</div>';
    (data.warnings || []).forEach(w => { html += '<div style="font-size:12px;color:#b45309;margin-top:2px;">⚠ ' + mpEsc(w) + '</div>'; });

    (data.boxes || []).forEach((bx, i) => {
        const origName = bx.box_name || '未命名事件';
        const meta = '压缩 ' + Number(bx.compression_count || 0) + ' 次 · ' + Number(bx.member_count || 0) + ' 条' + (bx.has_summary ? ' · 有总结' : '');
        html += '<div style="margin:10px 0;padding:12px;border:1px solid var(--border-color);border-radius:10px;">' +
            '<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;"><b>' + mpEsc(origName) + '</b>' +
            '<span style="font-size:12px;color:var(--text-muted);">' + mpEsc(meta) + '</span>' +
            (bx.status === 'unchanged' ? '<span style="font-size:12px;padding:1px 8px;border-radius:999px;background:#dcfce7;color:#166534;">不用动</span>' : '') +
            '</div>';
        const nameInput = '<input class="mp-checkup-name" data-index="' + i + '" value="' + mpEsc(bx.suggested_name || origName) + '" placeholder="盒名" style="' + inputStyle + 'margin-top:8px;">' +
            (bx.suggested_name ? '<div style="font-size:11px;color:var(--text-muted);margin:-4px 0 4px;">模型建议改名，原名：' + mpEsc(origName) + '</div>' : '');
        html += nameInput;
        const stay = (bx.members || []).filter(n => n.move_index === undefined || n.move_index === null);
        const incoming = (bx.members || []).filter(n => !(n.move_index === undefined || n.move_index === null));
        html += mpCheckupSection('留在盒里', '#059669', stay.map(n => '<div style="font-size:13px;line-height:1.6;padding:3px 0 3px 20px;">' + mpCheckupNodeText(n) + '</div>').join(''));
        html += mpCheckupSection('挪进来', '#0e7490', incoming.map(n => mpCheckupMoveLine(n, (n.from_box_id ? '← 来自「' + (n.from_box_name || '') + '」' : '← 来自单间'))).join(''));
        html += mpCheckupSection('移出去', '#9a3412', (bx.moved_out || []).map(n => mpCheckupMoveLine(n, '→ ' + (n.to || ''))).join(''));
        html += '</div>';
    });

    (data.new_boxes || []).forEach((g, gi) => {
        html += '<div style="margin:10px 0;padding:12px;border:1px dashed #2563eb;border-radius:10px;">' +
            '<div style="font-weight:700;color:#2563eb;">新盒</div>' +
            '<input class="mp-checkup-newname" data-group="' + gi + '" value="' + mpEsc(g.name || '') + '" placeholder="新盒名" style="' + inputStyle + 'margin-top:8px;">' +
            (g.nodes || []).map(n => mpCheckupMoveLine(n, (n.from_box_id ? '← 来自「' + (n.from_box_name || '') + '」' : '← 来自单间'))).join('') +
            '<div style="font-size:11px;color:var(--text-muted);margin-top:4px;">勾选不到 2 条时不建新盒，勾选的那条变成单间。</div>' +
            '</div>';
    });
    if ((data.singles || []).length) {
        html += '<div style="margin:10px 0;padding:12px;border:1px dashed #9a3412;border-radius:10px;">' +
            '<div style="font-weight:700;color:#9a3412;margin-bottom:4px;">移出成单间</div>' +
            data.singles.map(n => mpCheckupMoveLine(n, (n.from_box_id ? '← 来自「' + (n.from_box_name || '') + '」' : '← 来自单间'))).join('') + '</div>';
    }
    html += '<div style="display:flex;gap:8px;justify-content:flex-end;margin-top:14px;">' +
        '<button class="btn btn-sm" onclick="toggleCheckupChecks(false)">全不选</button>' +
        '<button class="btn btn-sm" onclick="toggleCheckupChecks(true)">全选</button>' +
        '<button class="btn btn-sm" onclick="clearCheckupPreviewArea()">取消</button>' +
        '<button class="btn btn-primary btn-sm" onclick="confirmEventBoxCheckup()">确认执行</button>' +
        '</div></div>';
    el.innerHTML = html;
}

function toggleCheckupChecks(checked) {
    document.querySelectorAll('.mp-checkup-move').forEach(cb => { cb.checked = checked; });
}

function mpCollectCheckupPayload() {
    const data = _mpCheckup || {};
    const checked = new Set();
    document.querySelectorAll('.mp-checkup-move').forEach(cb => { if (cb.checked) checked.add(Number(cb.dataset.move)); });
    const moves = (data.moves || []).filter((m, i) => checked.has(i));
    const boxes = (data.boxes || []).map((bx, i) => {
        const el = document.querySelector('.mp-checkup-name[data-index="' + i + '"]');
        const name = el ? el.value.trim() : '';
        const d = {box_id: bx.box_id};
        if (name && name !== (bx.box_name || '')) d.rename = name;
        return d;
    });
    const newBoxes = (data.new_boxes || []).map((g, gi) => {
        const el = document.querySelector('.mp-checkup-newname[data-group="' + gi + '"]');
        return {name: (el && el.value.trim()) || g.name || '未命名事件'};
    });
    return {boxes: boxes, moves: moves, new_boxes: newBoxes};
}

async function confirmEventBoxCheckup() {
    if (_mpCheckupRunning || !_mpCheckup || _mpCheckup.status === 'error') return;
    const payload = mpCollectCheckupPayload();
    const renames = payload.boxes.filter(b => b.rename).length;
    if ((payload.moves.length || renames) && !confirm('将挪动 ' + payload.moves.length + ' 条记忆' + (renames ? '、改名 ' + renames + ' 个盒子' : '') + '。继续吗？')) return;
    _mpCheckupRunning = true;
    try {
        mpMsg('正在执行事件盒调整...');
        const r = await mpFetchJson('/api/memory-palace/event-boxes/checkup/confirm', {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(payload)});
        const parts = ['挪动 ' + Number(r.moved || 0) + ' 条'];
        if ((r.new_boxes || []).length) parts.push('新建 ' + r.new_boxes.length + ' 个盒');
        if ((r.rewritten || []).length) parts.push('重写总结 ' + r.rewritten.length + ' 个');
        if ((r.dissolved || []).length) parts.push('解散 ' + r.dissolved.length + ' 个（只剩一条）');
        if (r.renamed) parts.push('改名 ' + r.renamed + ' 个');
        const problems = [];
        (r.rewrite_failed || []).forEach(x => problems.push('「' + (x.name || x.box_id) + '」重写总结失败，可以在盒子详情里点「压缩此盒」：' + (x.error || '')));
        (r.skipped || []).forEach(x => problems.push('「' + (x.name || x.box_id) + '」' + (x.error || '已跳过')));
        if (r.ignored_moves) problems.push(r.ignored_moves + ' 条挪动因为记忆已不在原盒等原因被忽略');
        clearCheckupPreviewArea();
        await loadMemoryPalace();
        if (typeof loadMemoryPalaceEventBoxes === 'function') { try { await loadMemoryPalaceEventBoxes(true); } catch (e) {} }
        mpMsg('事件盒体检已执行：' + parts.join('，') + (problems.length ? '。' + problems.join('；') : ''), problems.length ? 'error' : '');
    } catch (e) {
        mpMsg('事件盒体检执行失败：' + e.message, 'error');
    } finally {
        _mpCheckupRunning = false;
    }
}

async function renameMemoryPalaceEventBox(id, currentName) {
    id = id || _mpCurrentEventBoxId;
    if (!id) return;
    const name = prompt('新的盒名（5-12 字为宜）：', currentName || '');
    if (name === null) return;
    if (!name.trim()) { mpMsg('盒名不能为空', 'error'); return; }
    try {
        await mpFetchJson('/api/memory-palace/event-boxes/' + encodeURIComponent(id), {method:'PATCH', headers:{'Content-Type':'application/json'}, body:JSON.stringify({name: name.trim()})});
        mpMsg('已改名');
        await loadMemoryPalaceEventBoxes(true);
        await loadMemoryPalaceEventBoxDetail(id);
    } catch (e) { mpMsg('改名失败：' + e.message, 'error'); }
}

async function runMemoryPalaceConsolidation() {
    if (!confirm('将执行记忆巩固：客厅高重要性记忆晋升卧室，客厅超容量记忆移入阁楼。继续吗？')) return;
    try {
        mpMsg('巩固中...');
        const resp = await fetch('/api/memory-palace/consolidate', {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({})});
        const data = await resp.json();
        if (data.error || data.status === 'error') throw new Error(data.error || '巩固失败');
        mpMsg('巩固完成：晋升 ' + Number(data.promoted || 0) + ' 条，淘汰 ' + Number(data.evicted || 0) + ' 条');
        await loadMemoryPalace();
    } catch (e) { mpMsg('巩固失败：' + e.message, 'error'); }
}

async function modifyMemoryPalacePin() {
    const rawId = prompt('输入要修改的记忆短ID或完整ID，例如 #02 / 02 / mn_xxx');
    if (!rawId) return;
    const nodeId = resolveMemoryPalaceNodeIdInput(rawId);
    if (!nodeId) {
        mpMsg('没有找到这个记忆ID', 'error');
        return;
    }
    const rawDays = prompt('输入 pinDays：0=取消便利贴，1-30=从现在起置顶 N 天', '0');
    if (rawDays === null) return;
    const pinDays = parseInt(String(rawDays).trim(), 10);
    if (!Number.isFinite(pinDays) || pinDays < 0 || pinDays > 30) {
        mpMsg('pinDays 必须是 0-30 的整数', 'error');
        return;
    }

    let pinnedUntil = null;
    if (pinDays > 0) {
        const d = new Date();
        d.setDate(d.getDate() + pinDays);
        pinnedUntil = d.toISOString();
    }

    const btn = document.getElementById('mpModifyPinBtn');
    const oldText = btn ? btn.textContent : '';
    if (btn) {
        btn.disabled = true;
        btn.textContent = '修改中...';
    }
    try {
        const resp = await fetch('/api/memory-palace/nodes/' + encodeURIComponent(nodeId), {
            method: 'PUT',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({pinned_until: pinnedUntil})
        });
        const data = await resp.json();
        if (data.error || data.status === 'error') throw new Error(data.error || '修改失败');
        mpMsg(pinDays > 0 ? ('已设置便利贴：' + pinDays + ' 天') : '已取消便利贴');
        await loadMemoryPalace();
    } catch (e) {
        mpMsg('修改便利贴失败：' + e.message, 'error');
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.textContent = oldText || '修改便利贴';
        }
    }
}

function findMemoryPalaceInlineEditor(id) {
    const editors = document.querySelectorAll('.mp-inline-editor');
    for (let i = 0; i < editors.length; i++) {
        if ((editors[i].dataset.id || '') === id) return editors[i];
    }
    return null;
}

function hideMemoryPalaceInlineEditors() {
    document.querySelectorAll('.mp-inline-editor').forEach(function(el) { el.style.display = 'none'; el.innerHTML = ''; });
}

function openMemoryPalaceCreate() {
    hideMemoryPalaceInlineEditors();
    _mpEditingId = null;
    renderMemoryPalaceEditor(null);
}

function editMemoryPalaceNode(id) {
    const node = _mpNodes.find(n => n.id === id);
    if (!node) return;
    _mpEditingId = id;
    renderMemoryPalaceEditor(node);
}

function renderMemoryPalaceEditor(node) {
    const isEdit = !!node;
    hideMemoryPalaceInlineEditors();
    const globalEditor = document.getElementById('mpEditor');
    if (globalEditor) { globalEditor.style.display = 'none'; globalEditor.innerHTML = ''; }
    const el = isEdit ? findMemoryPalaceInlineEditor(node.id) : globalEditor;
    if (!el) return;
    const roomValue = node ? node.room : (_mpCurrentRoom || 'living_room');
    const roomOptions = _mpRooms.map(r => '<option value=\"' + mpEsc(r.room) + '\" ' + (r.room === roomValue ? 'selected' : '') + '>' + mpEsc(r.label) + '</option>').join('');
    el.style.display = 'block';
    el.innerHTML =
        '<h3 style=\"margin-bottom:14px;\">' + (isEdit ? '编辑记忆节点' : '新增记忆节点') + '</h3>' +
        '<div style=\"display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:14px;margin-bottom:14px;align-items:end;\">' +
            '<div><label class=\"form-label\">房间</label><select id=\"mpEditRoom\" class=\"select-input\" style=\"width:100%;box-sizing:border-box;\">' + roomOptions + '</select></div>' +
            '<div><label class=\"form-label\">记忆日期</label><input id=\"mpEditDate\" class=\"search-input\" style=\"width:100%;box-sizing:border-box;\" type=\"date\" value=\"' + mpEsc(node ? (node.date || '') : new Date().toISOString().slice(0, 10)) + '\"></div>' +
            '<div><label class=\"form-label\">重要性 1-10</label><input id=\"mpEditImportance\" class=\"search-input\" style=\"width:100%;box-sizing:border-box;\" type=\"number\" min=\"1\" max=\"10\" value=\"' + mpEsc(node ? node.importance : 5) + '\"></div>' +
            '<div><label class=\"form-label\">情绪 mood</label><input id=\"mpEditMood\" class=\"search-input\" style=\"width:100%;box-sizing:border-box;\" value=\"' + mpEsc(node ? (node.mood || 'neutral') : 'neutral') + '\"></div>' +
            '<div><label class=\"form-label\">标签</label><input id=\"mpEditTags\" class=\"search-input\" style=\"width:100%;box-sizing:border-box;\" placeholder=\"用顿号/逗号分隔\" value=\"' + mpEsc(node ? (node.tags || '') : '') + '\"></div>' +
            '<div><label class=\"form-label\">valence</label><input id=\"mpEditValence\" class=\"search-input\" style=\"width:100%;box-sizing:border-box;\" type=\"number\" step=\"0.1\" min=\"-1\" max=\"1\" value=\"' + mpEsc(node && node.valence != null ? node.valence : '') + '\"></div>' +
            '<div><label class=\"form-label\">arousal</label><input id=\"mpEditArousal\" class=\"search-input\" style=\"width:100%;box-sizing:border-box;\" type=\"number\" step=\"0.1\" min=\"-1\" max=\"1\" value=\"' + mpEsc(node && node.arousal != null ? node.arousal : '') + '\"></div>' +
        '</div>' +
        '<div style=\"margin-bottom:12px;\"><label class=\"form-label\">内容</label><textarea id=\"mpEditContent\" class=\"textarea\" style=\"width:100%;box-sizing:border-box;\" rows=\"8\" placeholder=\"用澈的第一人称写下这条记忆...\">' + mpEsc(node ? node.content : '') + '</textarea></div>' +
        '<div style=\"display:flex;gap:8px;flex-wrap:wrap;\">' +
            '<button class=\"btn btn-primary\" onclick=\"saveMemoryPalaceNode()\">保存</button>' +
            '<button class=\"btn btn-secondary\" onclick=\"closeMemoryPalaceEditor()\">取消</button>' +
        '</div>';
    el.scrollIntoView({behavior:'smooth', block:'nearest'});
}

function closeMemoryPalaceEditor() {
    const el = document.getElementById('mpEditor');
    if (el) { el.style.display = 'none'; el.innerHTML = ''; }
    hideMemoryPalaceInlineEditors();
    _mpEditingId = null;
}

async function saveMemoryPalaceNode() {
    const content = document.getElementById('mpEditContent')?.value?.trim() || '';
    if (!content) {
        alert('内容不能为空');
        return;
    }
    const valenceText = document.getElementById('mpEditValence')?.value;
    const arousalText = document.getElementById('mpEditArousal')?.value;
    const payload = {
        content,
        room: document.getElementById('mpEditRoom')?.value || 'living_room',
        date: document.getElementById('mpEditDate')?.value || null,
        tags: document.getElementById('mpEditTags')?.value?.trim() || '',
        importance: Number(document.getElementById('mpEditImportance')?.value || 5),
        mood: document.getElementById('mpEditMood')?.value?.trim() || 'neutral',
        valence: valenceText === '' ? null : Number(valenceText),
        arousal: arousalText === '' ? null : Number(arousalText)
    };
    const pinnedInput = document.getElementById('mpEditPinnedUntil');
    if (pinnedInput) payload.pinned_until = pinnedInput.value || null;

    try {
        const url = _mpEditingId ? '/api/memory-palace/nodes/' + encodeURIComponent(_mpEditingId) : '/api/memory-palace/nodes';
        const method = _mpEditingId ? 'PUT' : 'POST';
        const resp = await fetch(url, {
            method,
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify(payload)
        });
        const data = await resp.json();
        if (data.error) throw new Error(data.error);
        mpMsg(_mpEditingId ? '记忆已更新' : '记忆已新增');
        closeMemoryPalaceEditor();
        _mpCurrentRoom = payload.room || _mpCurrentRoom;
        await loadMemoryPalace();
    } catch (e) {
        mpMsg('保存失败：' + e.message, 'error');
    }
}

async function deleteMemoryPalaceNode(id) {
    const node = _mpNodes.find(n => n.id === id);
    if (!confirm('确定删除这条记忆？\\n' + (node ? (node.content || '').slice(0, 60) : id))) return;
    try {
        const resp = await fetch('/api/memory-palace/nodes/' + encodeURIComponent(id), {method: 'DELETE'});
        const data = await resp.json();
        if (data.error) throw new Error(data.error);
        mpMsg('记忆已删除');
        await loadMemoryPalace();
    } catch (e) {
        mpMsg('删除失败：' + e.message, 'error');
    }
}


function mpTagsHtml(tags, color) {
    const parts = String(tags || '').split(/[、,，\n]/).map(t => t.trim()).filter(Boolean);
    if (!parts.length) return '';
    return '<div style="margin-top:8px;display:flex;gap:6px;flex-wrap:wrap;">' +
        parts.slice(0, 8).map(t => '<span style="font-size:12px;padding:3px 8px;border-radius:999px;background:' + color + '18;color:' + color + ';">#' + mpEsc(t) + '</span>').join('') +
        '</div>';
}

async function loadMemoryPalaceEventBoxes(forceRefresh) {
    const listEl = document.getElementById('mpEventBoxList');
    if (!listEl) return;
    listEl.innerHTML = '<div style="color:var(--text-muted);padding:12px;">加载中...</div>';
    try {
        // 列表接口有 15 分钟缓存。删除事件盒 / 移出最后一条记忆之后缓存不会自动失效，
        // 左侧可能继续显示已经不存在的盒子。「刷新事件盒」按钮传 refresh=1 强制重查。
        const url = '/api/memory-palace/event-boxes?limit=100' + (forceRefresh ? '&refresh=1' : '');
        const data = await mpFetchJson(url);
        _mpEventBoxes = data.boxes || [];
        if (_mpCurrentEventBoxId && !_mpEventBoxes.some(b => b.id === _mpCurrentEventBoxId)) {
            _mpCurrentEventBoxId = null;
        }
        renderMemoryPalaceEventBoxes();
        if (_mpCurrentEventBoxId) {
            await loadMemoryPalaceEventBoxDetail(_mpCurrentEventBoxId);
        } else {
            const detailEl = document.getElementById('mpEventBoxDetail');
            if (detailEl) detailEl.innerHTML = '<div style="color:var(--text-muted);padding:16px;border:1px dashed var(--border-color);border-radius:10px;">选择一个事件盒查看详情。</div>';
        }
    } catch (e) {
        listEl.innerHTML = '<div style="color:#dc2626;padding:12px;">加载事件盒失败：' + mpEsc(e.message) + '</div>';
    }
}

function renderMemoryPalaceEventBoxes() {
    const el = document.getElementById('mpEventBoxList');
    if (!el) return;
    if (!_mpEventBoxes.length) {
        el.innerHTML = '<div style="color:var(--text-muted);padding:12px;">还没有事件盒。新的 relatedTo / sameAs 关联入库后会出现在这里。</div>';
        return;
    }
    el.innerHTML = _mpEventBoxes.map(box => {
        const active = box.id === _mpCurrentEventBoxId;
        const tags = mpTagsHtml(box.tags || '', active ? '#2563eb' : '#64748b');
        const updated = String(box.updated_at || '').slice(0, 19).replace('T', ' ');
        return '<button type="button" class="mp-event-box-card" data-id="' + mpEsc(box.id) + '" ' +
            'style="text-align:left;width:100%;border:1px solid ' + (active ? '#2563eb' : 'var(--border-color)') + ';background:' + (active ? '#eff6ff' : '#fff') + ';border-radius:10px;padding:12px;cursor:pointer;">' +
            '<div style="font-weight:800;color:' + (active ? '#1d4ed8' : 'var(--text-primary)') + ';">' + mpEsc(box.name || '未命名事件') + '</div>' +
            '<div style="font-size:12px;color:var(--text-muted);margin-top:4px;">live ' + Number(box.live_count || 0) + ' · archived ' + Number(box.archived_count || 0) + ' · 压缩 ' + Number(box.compression_count || 0) + '</div>' +
            tags +
            '<div style="font-size:11px;color:var(--text-muted);margin-top:8px;">' + mpEsc(updated || box.id) + '</div>' +
        '</button>';
    }).join('');
}

function mpEventBoxCompressMsg(data) {
    const compressed = Number(data.compressed || 0);
    const failures = data.failures || [];
    if (!failures.length) {
        return {text: '事件盒压缩完成：压缩 ' + compressed + ' 个', level: ''};
    }
    // 解析失败时把模型原始返回直接放进括号，方便一眼看出是输出坏了还是没返回东西
    const detail = failures.map(f => String(f.raw || '(空)')).join(' ｜ ');
    return {text: '事件盒压缩失败：解析不成功(' + detail + ')', level: 'error'};
}

async function compressMemoryPalaceEventBoxes() {
    if (_mpCompressRunning) return;
    if (!confirm('将调用记忆模型压缩达到阈值的事件盒，压缩后的 live 节点会归档并生成 summary。继续吗？')) return;
    _mpCompressRunning = true;
    try {
        mpMsg('正在压缩可压缩事件盒...');
        const resp = await fetch('/api/memory-palace/event-boxes/compress', {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({})
        });
        const data = await resp.json();
        if (data.error || data.status === 'error') throw new Error(data.error || '压缩失败');
        const info = mpEventBoxCompressMsg(data);
        mpMsg(info.text, info.level);
        await loadMemoryPalace();
    } catch (e) {
        mpMsg('事件盒压缩失败：' + e.message, 'error');
    } finally {
        _mpCompressRunning = false;
    }
}

async function repairMemoryPalaceEventBoxMembership() {
    if (!confirm('检查并修复事件盒成员数据：把 summary 节点从 live/archived 列表里摘出来，清掉指向别的盒的跨盒引用。不会删除任何记忆。继续吗？')) return;
    try {
        mpMsg('正在检查事件盒成员数据...');
        const resp = await fetch('/api/memory-palace/event-boxes/repair-membership', {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({})
        });
        const data = await resp.json();
        if (data.error || data.status === 'error') throw new Error(data.error || '修复失败');
        const n = Number(data.fixed || 0);
        if (n === 0) {
            mpMsg('事件盒成员数据检查完成：没有发现需要修复的盒', 'success');
        } else {
            const detail = (data.details || []).map(d => {
                const parts = [];
                const sum = [...(d.removed_summary_from_live || []), ...(d.removed_summary_from_archived || [])];
                if (sum.length) parts.push('摘出 summary ' + sum.length + ' 条');
                if ((d.removed_cross_box_members || []).length) parts.push('清跨盒 ' + d.removed_cross_box_members.length + ' 条');
                return (d.box_name || d.box_id) + '(' + (parts.join('、') || '无') + ')';
            }).join('｜');
            mpMsg('事件盒成员数据修复完成：修了 ' + n + ' 个盒 —— ' + detail, 'success');
        }
        await loadMemoryPalaceEventBoxes(true);
    } catch (e) {
        mpMsg('事件盒成员数据修复失败：' + e.message, 'error');
    }
}

async function selectMemoryPalaceEventBox(id) {
    _mpCurrentEventBoxId = id || null;
    renderMemoryPalaceEventBoxes();
    if (id) await loadMemoryPalaceEventBoxDetail(id);
}


function mpEventBoxTimeText(value) {
    if (!value) return '';
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return String(value).slice(0, 19).replace('T', ' ');
    const pad = n => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
}

function mpEventBoxSectionHtml(title, nodes, emptyText, collapsed) {
    const body = (nodes || []).map(n => { const acts = []; if (!n.is_box_summary) acts.push('<button class=\"btn btn-secondary btn-sm mp-remove-node-from-box\" data-id=\"' + mpEsc(n.id || '') + '\" data-box-id=\"' + mpEsc(_mpCurrentEventBoxId || '') + '\">移出盒</button>'); if (collapsed && n.archived) acts.push('<button class=\"btn btn-secondary btn-sm mp-revive-archived-node\" data-id=\"' + mpEsc(n.id || '') + '\">复活</button>'); return mpEventBoxNodeHtml(n, {actions: acts.length ? '<div style=\"margin-top:8px;display:flex;justify-content:flex-end;gap:8px;flex-wrap:wrap;\">' + acts.join('') + '</div>' : ''}); }).join('') || '<div style="color:var(--text-muted);padding:12px;border:1px dashed var(--border-color);border-radius:10px;">' + mpEsc(emptyText || '暂无节点') + '</div>';
    if (collapsed) {
        return '<details style="margin-top:12px;border:1px solid var(--border-color);border-radius:12px;background:#fff;">' +
            '<summary style="cursor:pointer;padding:12px 14px;font-weight:800;">' + mpEsc(title) + ' <span style="color:var(--text-muted);font-weight:500;">(' + Number((nodes || []).length) + ')</span></summary>' +
            '<div style="display:flex;flex-direction:column;gap:10px;padding:0 14px 14px;">' + body + '</div>' +
        '</details>';
    }
    return '<div style="margin-top:12px;">' +
        '<div style="font-weight:800;margin-bottom:8px;">' + mpEsc(title) + ' <span style="color:var(--text-muted);font-weight:500;">(' + Number((nodes || []).length) + ')</span></div>' +
        '<div style="display:flex;flex-direction:column;gap:10px;">' + body + '</div>' +
    '</div>';
}

function mpEventBoxStatHtml(label, value, color) {
    return '<div style="padding:8px 10px;border:1px solid var(--border-color);border-radius:10px;background:#f8fafc;min-width:82px;">' +
        '<div style="font-size:11px;color:var(--text-muted);">' + mpEsc(label) + '</div>' +
        '<div style="font-weight:800;color:' + (color || 'var(--text-color)') + ';margin-top:2px;">' + mpEsc(value) + '</div>' +
    '</div>';
}

function mpEventBoxNodeHtml(node, opts) {
    opts = opts || {};
    const room = mpRoomMeta(node.room);
    const color = node.is_box_summary ? '#7c3aed' : (node.archived ? '#64748b' : (room.color || '#64748b'));
    const label = node.is_box_summary ? 'summary' : (node.archived ? 'archived' : 'live');
    const date = node.date || String(node.created_at || '').slice(0, 10);
    return '<div style="border:1px solid var(--border-color);border-left:4px solid ' + color + ';border-radius:10px;padding:12px;background:#fff;">' +
        '<div style="display:flex;justify-content:space-between;gap:8px;align-items:flex-start;">' +
            '<div style="font-size:12px;color:var(--text-muted);">' + mpEsc(label) + ' · ' + mpEsc(room.label || node.room || '') + ' · ' + mpEsc(date || '') + '</div>' +
            '<div style="font-size:12px;color:var(--text-muted);white-space:nowrap;">importance ' + mpEsc(node.importance || 5) + ' · ' + mpEsc(node.mood || 'neutral') + '</div>' +
        '</div>' +
        '<div style="white-space:pre-wrap;line-height:1.6;margin-top:8px;font-size:14px;">' + mpEsc(node.content || '') + '</div>' +
        mpTagsHtml(node.tags || '', color) +
        (opts.actions || '') +
    '</div>';
}

async function loadMemoryPalaceEventBoxDetail(id) {
    const el = document.getElementById('mpEventBoxDetail');
    if (!el) return;
    el.innerHTML = '<div style="color:var(--text-muted);padding:16px;">加载中...</div>';
    try {
        const resp = await fetch('/api/memory-palace/event-boxes/' + encodeURIComponent(id));
        const data = await resp.json();
        if (data.error || data.status === 'error') throw new Error(data.error || '加载失败');
        const box = data.box || {};
        const nodes = data.nodes || [];
        const summaryNodes = nodes.filter(n => n.is_box_summary);
        const liveNodes = nodes.filter(n => !n.is_box_summary && !n.archived);
        const archivedNodes = nodes.filter(n => n.archived && !n.is_box_summary);
        const tags = mpTagsHtml(box.tags || '', '#2563eb');
        const statusBadge = box.sealed
            ? '<span style="display:inline-flex;align-items:center;padding:3px 8px;border-radius:999px;background:#fee2e2;color:#991b1b;font-size:12px;font-weight:700;">sealed</span>'
            : '<span style="display:inline-flex;align-items:center;padding:3px 8px;border-radius:999px;background:#dcfce7;color:#166534;font-size:12px;font-weight:700;">open</span>';
        const metaLines = [];
        metaLines.push('ID: ' + (box.id || ''));
        if (box.predecessor_box_id) metaLines.push('前任盒: ' + box.predecessor_box_id);
        if (box.summary_node_id) metaLines.push('summary: ' + box.summary_node_id);
        if (box.last_compressed_at) metaLines.push('最后压缩: ' + mpEventBoxTimeText(box.last_compressed_at));
        const stats = [
            mpEventBoxStatHtml('live', Number(box.live_count || liveNodes.length), '#059669'),
            mpEventBoxStatHtml('archived', Number(box.archived_count || archivedNodes.length), '#64748b'),
            mpEventBoxStatHtml('压缩次数', Number(box.compression_count || 0), '#7c3aed')
        ].join('');
        el.innerHTML = '<div style="border:1px solid var(--border-color);border-radius:12px;padding:14px;background:#fff;">' +
            '<div style="display:flex;justify-content:space-between;gap:12px;align-items:flex-start;flex-wrap:wrap;">' +
                '<div style="min-width:220px;">' +
                    '<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">' +
                        '<div style="font-weight:900;font-size:18px;">' + mpEsc(box.name || '未命名事件') + '</div>' + statusBadge +
                        '<button class="btn btn-secondary btn-sm mp-close-event-box-detail" style="margin-left:6px;">关闭详情</button>' +
                    '</div>' +
                    '<div style="font-size:12px;color:var(--text-muted);margin-top:6px;line-height:1.6;white-space:pre-wrap;">' + mpEsc(metaLines.join('\n')) + '</div>' +
                    '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px;">' +
                        '<button class="btn btn-secondary btn-sm mp-rename-event-box" data-id="' + mpEsc(box.id || '') + '" data-name="' + mpEsc(box.name || '') + '">改名</button>' +
                        '<button class="btn btn-secondary btn-sm mp-compress-current-box" data-id="' + mpEsc(box.id || '') + '">压缩此盒</button>' +
                        '<button class="btn btn-secondary btn-sm mp-undo-compress-box" data-id="' + mpEsc(box.id || '') + '">撤回上次压缩</button>' +
                        '<button class="btn btn-secondary btn-sm mp-toggle-sealed-box" data-id="' + mpEsc(box.id || '') + '" data-sealed="' + (box.sealed ? 'false' : 'true') + '">' + (box.sealed ? '解除封盒' : '封盒') + '</button>' +
                        '<button class="btn btn-secondary btn-sm mp-unbind-live-box" data-id="' + mpEsc(box.id || '') + '">清空 live</button>' +
                        '<button class="btn btn-secondary btn-sm mp-delete-event-box" data-id="' + mpEsc(box.id || '') + '" style="border-color:#dc2626;color:#dc2626;">删除事件盒</button>' +
                    '</div>' +
                '</div>' +
                '<div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:flex-end;">' + stats + '</div>' +
            '</div>' +
            tags +
            mpEventBoxSectionHtml('Summary', summaryNodes, '尚未生成 summary。达到压缩阈值后会在这里置顶显示。') +
            mpEventBoxSectionHtml('Live 节点', liveNodes, '暂无 live 节点。') +
            mpEventBoxSectionHtml('Archived 节点', archivedNodes, '暂无 archived 节点。', true) +
        '</div>';
    } catch (e) {
        el.innerHTML = '<div style="color:#dc2626;padding:16px;border:1px solid #fecaca;border-radius:10px;background:#fff;">加载事件盒详情失败：' + mpEsc(e.message) + '</div>';
    }
}


async function compressCurrentMemoryPalaceEventBox(id) {
    id = id || _mpCurrentEventBoxId;
    if (!id || _mpCompressRunning) return;
    if (!confirm('将立即压缩这个事件盒的 live 节点。继续吗？')) return;
    _mpCompressRunning = true;
    try {
        mpMsg('正在压缩此事件盒...');
        const resp = await fetch('/api/memory-palace/event-boxes/compress', {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({box_ids:[id], threshold:2})});
        const data = await resp.json();
        if (data.error || data.status === 'error') throw new Error(data.error || '压缩失败');
        const info = mpEventBoxCompressMsg(data);
        mpMsg(info.text, info.level);
        await loadMemoryPalaceEventBoxes();
        await loadMemoryPalaceEventBoxDetail(id);
    } catch (e) {
        mpMsg('压缩此盒失败：' + e.message, 'error');
    } finally {
        _mpCompressRunning = false;
    }
}

async function undoMemoryPalaceEventBoxCompression(id) {
    id = id || _mpCurrentEventBoxId;
    if (!id || _mpCompressRunning) return;
    if (!confirm('撤回这个事件盒的上次压缩？会把上次压缩的 archived 节点恢复为 live。继续吗？')) return;
    _mpCompressRunning = true;
    try {
        mpMsg('正在撤回上次压缩...');
        const resp = await fetch('/api/memory-palace/event-boxes/' + encodeURIComponent(id) + '/undo-compress', {
            method: 'POST',
            headers: {'Content-Type':'application/json'},
            body: JSON.stringify({})
        });
        const data = await resp.json();
        if (data.error || data.status === 'error') throw new Error(data.error || '撤回失败');
        let msg = '已撤回上次压缩：恢复 ' + Number(data.restored || 0) + ' 条';
        if (data.summary_restored) msg += '，已恢复旧 summary';
        if (data.warning) msg += '；' + data.warning;
        mpMsg(msg);
        await loadMemoryPalaceEventBoxes();
        await loadMemoryPalaceEventBoxDetail(id);
    } catch (e) {
        mpMsg('撤回压缩失败：' + e.message, 'error');
    } finally {
        _mpCompressRunning = false;
    }
}


async function setMemoryPalaceEventBoxSealed(id, sealed) {
    id = id || _mpCurrentEventBoxId;
    if (!id) return;
    if (!confirm((sealed ? '封盒后后续相关记忆会开延续盒。' : '解除封盒后后续相关记忆可能继续写入此盒。') + '继续吗？')) return;
    try {
        const resp = await fetch('/api/memory-palace/event-boxes/' + encodeURIComponent(id), {method:'PATCH', headers:{'Content-Type':'application/json'}, body:JSON.stringify({sealed:!!sealed})});
        const data = await resp.json();
        if (data.error || data.status === 'error') throw new Error(data.error || '更新失败');
        mpMsg(sealed ? '已封盒' : '已解除封盒');
        await loadMemoryPalaceEventBoxes();
        await loadMemoryPalaceEventBoxDetail(id);
    } catch (e) { mpMsg('更新事件盒失败：' + e.message, 'error'); }
}

async function unbindMemoryPalaceEventBoxLive(id) {
    id = id || _mpCurrentEventBoxId;
    if (!id) return;
    if (!confirm('将把此盒所有 live 节点移出事件盒，summary 和 archived 保持不动。继续吗？')) return;
    try {
        const resp = await fetch('/api/memory-palace/event-boxes/' + encodeURIComponent(id) + '/unbind-live', {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({})});
        const data = await resp.json();
        if (data.error || data.status === 'error') throw new Error(data.error || '清空失败');
        mpMsg('已移出 live 节点：' + Number(data.moved || 0) + ' 条');
        if (data.deleted) _mpCurrentEventBoxId = null;
        await loadMemoryPalace();
        if (_mpCurrentEventBoxId) await loadMemoryPalaceEventBoxDetail(_mpCurrentEventBoxId);
    } catch (e) { mpMsg('清空 live 池失败：' + e.message, 'error'); }
}

async function reviveMemoryPalaceArchivedNode(id) {
    if (!id) return;
    if (!confirm('将这条 archived 记忆复活为 live 节点。继续吗？')) return;
    try {
        const resp = await fetch('/api/memory-palace/nodes/' + encodeURIComponent(id) + '/revive', {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({})});
        const data = await resp.json();
        if (data.error || data.status === 'error') throw new Error(data.error || '复活失败');
        mpMsg('已复活 archived 节点');
        await loadMemoryPalaceEventBoxes();
        if (_mpCurrentEventBoxId) await loadMemoryPalaceEventBoxDetail(_mpCurrentEventBoxId);
        await loadMemoryPalaceNodes(_mpCurrentRoom);
    } catch (e) { mpMsg('复活 archived 节点失败：' + e.message, 'error'); }
}


async function addMemoryPalaceNodeToCurrentBox(nodeId) {
    if (!_mpCurrentEventBoxId) { mpMsg('请先选择一个事件盒', 'error'); return; }
    if (!nodeId) return;
    if (!confirm('将这条记忆加入当前事件盒。继续吗？')) return;
    try {
        const resp = await fetch('/api/memory-palace/event-boxes/' + encodeURIComponent(_mpCurrentEventBoxId) + '/add-node', {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({node_id:nodeId})});
        const data = await resp.json();
        if (data.error || data.status === 'error') throw new Error(data.error || '加入失败');
        mpMsg('已加入当前事件盒');
        await loadMemoryPalaceEventBoxes();
        await loadMemoryPalaceEventBoxDetail(_mpCurrentEventBoxId);
        await loadMemoryPalaceNodes(_mpCurrentRoom);
    } catch (e) { mpMsg('加入事件盒失败：' + e.message, 'error'); }
}

async function removeMemoryPalaceNodeFromBox(nodeId, boxId) {
    boxId = boxId || _mpCurrentEventBoxId;
    if (!nodeId || !boxId) return;
    if (!confirm('将这条记忆从当前事件盒移出，恢复为独立记忆。继续吗？')) return;
    try {
        const resp = await fetch('/api/memory-palace/event-boxes/' + encodeURIComponent(boxId) + '/remove-node', {
            method:'POST',
            headers:{'Content-Type':'application/json'},
            body:JSON.stringify({node_id: nodeId})
        });
        const data = await resp.json();
        if (data.error || data.status === 'error') throw new Error(data.error || '移出失败');
        mpMsg(data.removed ? '已从当前事件盒移出' : '这条记忆不在当前事件盒中');
        if (data.deleted) _mpCurrentEventBoxId = null;
        await loadMemoryPalaceEventBoxes();
        if (_mpCurrentEventBoxId) await loadMemoryPalaceEventBoxDetail(_mpCurrentEventBoxId);
        await loadMemoryPalaceNodes(_mpCurrentRoom);
    } catch (e) { mpMsg('移出事件盒失败：' + e.message, 'error'); }
}

async function deleteMemoryPalaceEventBox(id) {
    id = id || _mpCurrentEventBoxId;
    if (!id) return;
    if (!confirm('删除这个事件盒？不会删除盒内记忆；普通记忆会恢复为独立记忆，summary 会归档。继续吗？')) return;
    try {
        const resp = await fetch('/api/memory-palace/event-boxes/' + encodeURIComponent(id), {
            method:'DELETE',
            headers:{'Content-Type':'application/json'},
            body:JSON.stringify({})
        });
        const data = await resp.json();
        if (data.error || data.status === 'error') throw new Error(data.error || '删除失败');
        mpMsg('事件盒已删除');
        if (_mpCurrentEventBoxId === id) _mpCurrentEventBoxId = null;
        await loadMemoryPalaceEventBoxes();
        const detail = document.getElementById('mpEventBoxDetail');
        if (detail) detail.innerHTML = '<div style="color:var(--text-muted);padding:16px;">事件盒已删除。</div>';
        await loadMemoryPalaceNodes(_mpCurrentRoom);
    } catch (e) { mpMsg('删除事件盒失败：' + e.message, 'error'); }
}

function resolveMemoryPalaceNodeIdInput(value) {
    const text = String(value || '').trim();
    if (!text) return '';
    const m = text.match(/^#?0*(\d+)$/);
    if (m) {
        const idx = parseInt(m[1], 10) - 1;
        if (idx >= 0 && idx < _mpNodes.length && _mpNodes[idx] && _mpNodes[idx].id) {
            return String(_mpNodes[idx].id);
        }
    }
    return text;
}

async function manualBindMemoryPalaceNode(nodeId) {
    if (!nodeId) return;
    const otherId = prompt('输入另一条记忆节点编号或ID，例如 #02 / 02 / mn_xxx');
    if (!otherId) return;
    const resolvedOtherId = resolveMemoryPalaceNodeIdInput(otherId);
    if (!resolvedOtherId) return;
    const name = prompt('事件盒名称（可留空）') || '';
    const tags = prompt('事件标签（可留空，用逗号/顿号分隔）') || '';
    try {
        const resp = await fetch('/api/memory-palace/event-boxes/manual-bind', {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({node_id:nodeId, existing_node_id:resolvedOtherId, eventName:name.trim(), eventTags:tags.trim()})});
        const data = await resp.json();
        if (data.error || data.status === 'error') throw new Error(data.error || '绑定失败');
        mpMsg('手动绑定完成：触达事件盒 ' + Number(data.event_boxes || 0) + ' 个');
        await loadMemoryPalace();
    } catch (e) { mpMsg('手动绑定失败：' + e.message, 'error'); }
}

function initMemoryPalaceInteractions() {
    const section = document.getElementById('section-memory-palace');
    if (!section || section.dataset.mpBound === '1') return;
    section.dataset.mpBound = '1';
    section.addEventListener('click', (event) => {
        const backfillBtn = event.target.closest('#mpBackfillBtn');
        if (backfillBtn) {
            event.preventDefault();
            backfillMemoryPalaceEmbeddings();
            return;
        }
        const roomCard = event.target.closest('.mp-room-card');
        if (roomCard) {
            selectMemoryPalaceRoom(roomCard.dataset.room || '');
            return;
        }
        const addCurrentBoxBtn = event.target.closest('.mp-add-node-current-box');
        if (addCurrentBoxBtn) { addMemoryPalaceNodeToCurrentBox(addCurrentBoxBtn.dataset.id || ''); return; }
        const manualBindBtn = event.target.closest('.mp-manual-bind-node');
        if (manualBindBtn) { manualBindMemoryPalaceNode(manualBindBtn.dataset.id || ''); return; }
        const removeFromBoxBtn = event.target.closest('.mp-remove-node-from-box');
        if (removeFromBoxBtn) { removeMemoryPalaceNodeFromBox(removeFromBoxBtn.dataset.id || '', removeFromBoxBtn.dataset.boxId || ''); return; }
        const deleteEventBoxBtn = event.target.closest('.mp-delete-event-box');
        if (deleteEventBoxBtn) { deleteMemoryPalaceEventBox(deleteEventBoxBtn.dataset.id || ''); return; }
        const editBtn = event.target.closest('.mp-edit-node');
        if (editBtn) {
            editMemoryPalaceNode(editBtn.dataset.id || '');
            return;
        }
        const deleteBtn = event.target.closest('.mp-delete-node');
        if (deleteBtn) {
            deleteMemoryPalaceNode(deleteBtn.dataset.id || '');
            return;
        }
        const renameBoxBtn = event.target.closest('.mp-rename-event-box');
        if (renameBoxBtn) { renameMemoryPalaceEventBox(renameBoxBtn.dataset.id || '', renameBoxBtn.dataset.name || ''); return; }
        const compressBoxBtn = event.target.closest('.mp-compress-current-box');
        if (compressBoxBtn) { compressCurrentMemoryPalaceEventBox(compressBoxBtn.dataset.id || ''); return; }
        const undoCompressBtn = event.target.closest('.mp-undo-compress-box');
        if (undoCompressBtn) { undoMemoryPalaceEventBoxCompression(undoCompressBtn.dataset.id || ''); return; }
        const toggleSealedBtn = event.target.closest('.mp-toggle-sealed-box');
        if (toggleSealedBtn) { setMemoryPalaceEventBoxSealed(toggleSealedBtn.dataset.id || '', toggleSealedBtn.dataset.sealed === 'true'); return; }
        const unbindLiveBtn = event.target.closest('.mp-unbind-live-box');
        if (unbindLiveBtn) { unbindMemoryPalaceEventBoxLive(unbindLiveBtn.dataset.id || ''); return; }
        const reviveBtn = event.target.closest('.mp-revive-archived-node');
        if (reviveBtn) { reviveMemoryPalaceArchivedNode(reviveBtn.dataset.id || ''); return; }
        const closeDetailBtn = event.target.closest('.mp-close-event-box-detail');
        if (closeDetailBtn) { closeMemoryPalaceEventBoxDetail(); return; }
        const eventBoxBtn = event.target.closest('.mp-event-box-card');
        if (eventBoxBtn) {
            selectMemoryPalaceEventBox(eventBoxBtn.dataset.id || '');
        }
    });

    section.addEventListener('change', (event) => {
        const showIds = event.target.closest('#mpShowNodeIds');
        if (showIds) {
            _mpShowNodeIds = !!showIds.checked;
            renderMemoryPalaceNodes();
        }
    });
}

// ─── 召回调试：来源标注 + 打分拆解 ───────────────────────

const MP_DEBUG_SOURCE_META = {
    pinned:     {label: '📌 便利贴', color: '#b45309', desc: '置顶强制注入，不参与打分'},
    activation: {label: '🔗 扩散激活', color: '#7c3aed', desc: '不是搜到的，是从种子记忆沿关联网络联想出来的'},
    date:       {label: '📅 日期命中', color: '#0891b2', desc: '问句里的时间指代直接命中这条记忆的日期'},
    context:    {label: '💬 上下文路', color: '#0d9488', desc: '由上文拼成的查询命中，分数已打五折'},
    fallback:   {label: '🔍 兜底路', color: '#64748b', desc: '没能拆出查询片段时的整句检索'},
    search:     {label: '🔍 检索命中', color: '#2563eb', desc: '向量或关键词检索命中'}
};

function mpDebugSourceMeta(node) {
    const src = node.source || 'search';
    if (MP_DEBUG_SOURCE_META[src]) return MP_DEBUG_SOURCE_META[src];
    // spike0 / spike1 / q 这类是「用户消息拆出的第 N 路查询」
    return {label: '🔍 查询路 ' + src, color: '#2563eb', desc: '用户消息拆出的这一路查询命中'};
}

function mpDebugBar(value, max, color) {
    const pct = Math.max(0, Math.min(100, (Number(value) / (max || 1)) * 100));
    return '<div style="height:6px;background:#f1f5f9;border-radius:999px;overflow:hidden;">' +
        '<div style="height:100%;width:' + pct.toFixed(1) + '%;background:' + color + ';"></div>' +
    '</div>';
}

function mpDebugMetricRow(label, raw, weight, contribution, color, note) {
    const rawText = raw == null ? '—' : Number(raw).toFixed(3);
    const wText = weight == null ? '' : ' × ' + Number(weight).toFixed(2);
    const cText = contribution == null ? '—' : Number(contribution).toFixed(3);
    return '<div style="display:grid;grid-template-columns:88px 1fr 130px;gap:8px;align-items:center;padding:4px 0;">' +
        '<div style="font-size:12px;color:var(--text-muted);">' + mpEsc(label) + '</div>' +
        '<div>' + mpDebugBar(contribution, 0.6, color) +
            (note ? '<div style="font-size:11px;color:#b45309;margin-top:3px;">' + mpEsc(note) + '</div>' : '') +
        '</div>' +
        '<div style="font-size:12px;font-family:ui-monospace,monospace;text-align:right;">' +
            mpEsc(rawText) + mpEsc(wText) + ' = <b>' + mpEsc(cText) + '</b>' +
        '</div>' +
    '</div>';
}

function mpDebugScoreBreakdownHtml(node) {
    const ex = node.score_explain;
    if (!ex) {
        if (node.source === 'pinned') {
            return '<div style="margin-top:8px;font-size:12px;color:var(--text-muted);">便利贴不参与打分，直接置顶注入。</div>';
        }
        return '';
    }
    const w = ex.weights || {};
    const p = ex.parts || {};
    const rows = [
        mpDebugMetricRow('相似度', ex.similarity, w.similarity, p.similarity, '#2563eb',
            ex.recency_redistributed ? '新近度已见底，它的权重转给了相似度和重要性' : ''),
        mpDebugMetricRow('新近度', ex.recency, w.recency, p.recency, '#059669',
            ex.recency_redistributed ? '权重已归零' : ''),
        mpDebugMetricRow('重要性', ex.importance, w.importance, p.importance, '#d97706', ''),
        mpDebugMetricRow('熟悉度', null, null, p.familiarity, '#9333ea',
            Number(p.familiarity) >= 0.049 ? '访问次数加成已封顶' : ''),
        (ex.first_exposure_bonus > 0
            ? mpDebugMetricRow('首曝加成', null, null, ex.first_exposure_bonus, '#0891b2',
                '从未被检索过的新记忆，随时间衰减')
            : '')
    ].join('');
    const pctText = ex.vector_percentile == null ? '' :
        '　（向量分击败了全库 ' + ex.vector_percentile + '% 的记忆）';
    const simDetail = '<div style="margin-top:6px;padding:8px 10px;background:#f8fafc;border-radius:8px;font-size:12px;color:var(--text-muted);font-family:ui-monospace,monospace;">' +
        '相似度 = 向量 ' + Number(ex.vector).toFixed(3) + ' × 0.85 + 关键词 ' + Number(ex.bm25).toFixed(3) + ' × 0.15' +
        (pctText ? '<br>' + mpEsc(pctText) : '') +
    '</div>';
    const extras = [];
    if (node._context_discount) extras.push('上下文路折扣 ×' + node._context_discount);
    if (node._date_boost) extras.push('日期加成 +' + node._date_boost);
    return '<details style="margin-top:10px;">' +
        '<summary style="cursor:pointer;font-size:12px;color:var(--primary-color);">打分拆解</summary>' +
        '<div style="margin-top:8px;padding:10px;border:1px solid var(--border-color);border-radius:8px;background:#fff;">' +
            rows + simDetail +
            (extras.length ? '<div style="margin-top:8px;font-size:12px;color:#b45309;">' + mpEsc(extras.join(' · ')) + '</div>' : '') +
        '</div>' +
    '</details>';
}

function mpDebugActivationHtml(node) {
    const a = node.activation_explain;
    if (!a) return '';
    const LINK_LABELS = {temporal: '时间关联', emotional: '情绪关联', person: '人物关联', causal: '因果关联', metaphor: '隐喻关联'};
    return '<div style="margin-top:10px;padding:10px;border:1px solid #ddd6fe;border-radius:8px;background:#faf5ff;font-size:12px;">' +
        '<div style="font-weight:700;color:#6d28d9;margin-bottom:6px;">联想来源</div>' +
        '<div style="color:var(--text-muted);line-height:1.7;font-family:ui-monospace,monospace;">' +
            '经由 ' + mpEsc(LINK_LABELS[a.link_type] || a.link_type) + '（强度 ' + Number(a.link_strength).toFixed(2) + '）<br>' +
            '激活分 = 种子 ' + Number(a.seed_score).toFixed(3) +
            ' × 强度 ' + Number(a.link_strength).toFixed(2) +
            ' × 类型权重 ' + a.type_weight +
            ' × 衰减 ' + a.decay +
            ' = <b>' + Number(a.activation_score).toFixed(4) + '</b>' +
        '</div>' +
        '<div style="margin-top:6px;color:var(--text-muted);">种子记忆 ID: ' + mpEsc(a.from_id || '') + '</div>' +
    '</div>';
}

function mpDebugNodeCardHtml(node, idx, data) {
    const room = mpRoomMeta(node.room);
    const meta = mpDebugSourceMeta(node);
    const score = node.score == null ? '' : Number(node.score).toFixed(3);
    const scoreText = node.source === 'pinned' ? '置顶' : score;
    const accessText = node.access_count ? '访问 ' + node.access_count + ' 次' : '未访问';
    const lastAccess = String(node.last_accessed_at || '').slice(0, 16).replace('T', ' ');
    return '<div style="border:1px solid var(--border-color);border-left:4px solid ' + meta.color + ';border-radius:10px;padding:12px;margin-top:8px;background:#fff;">' +
        '<div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;font-size:12px;color:var(--text-muted);">' +
            '<span>#' + (idx + 1) + ' · ' + mpEsc(room.label || node.room) +
                ' · <b style="color:' + meta.color + ';">' + meta.label + '</b>' +
                ' · 最终分 <b style="font-family:ui-monospace,monospace;">' + mpEsc(scoreText) + '</b></span>' +
            '<span>' + mpEsc(node.date || '') + '</span>' +
        '</div>' +
        '<div style="font-size:11px;color:var(--text-muted);margin-top:4px;">' + mpEsc(meta.desc) + '</div>' +
        (node._hit_query ? '<div style="font-size:11px;color:var(--text-muted);margin-top:4px;">命中查询：' + mpEsc(String(node._hit_query).slice(0, 60)) + '</div>' : '') +
        '<div style="margin-top:8px;white-space:pre-wrap;line-height:1.55;">' + mpEsc(node.content || '') + '</div>' +
        '<div style="margin-top:8px;font-size:12px;color:var(--text-muted);">' +
            'importance ' + mpEsc(node.importance || 5) + ' · ' + mpEsc(node.mood || 'neutral') +
            ' · ' + mpEsc(accessText) + (lastAccess ? ' · 上次召回 ' + mpEsc(lastAccess) : '') +
        '</div>' +
        mpDebugActivationHtml(node) +
        mpDebugScoreBreakdownHtml(node) +
    '</div>';
}

function mpDebugVectorDistHtml(dist) {
    if (!dist || !dist.count) return '';
    const topGap = Number(dist.top_gap || 0);
    // 判断向量分有没有区分力：看最高分比中位数高多少。差不到 0.05 说明模型
    // 对这批数据基本一视同仁，绝对阈值就没有意义。
    const weak = topGap < 0.05;
    const color = weak ? '#b45309' : '#059669';
    const bars = (dist.buckets || []).map(b => {
        const maxCount = Math.max.apply(null, (dist.buckets || []).map(x => x.count)) || 1;
        const h = Math.max(2, Math.round((b.count / maxCount) * 44));
        return '<div title="' + b.from + ' ~ ' + b.to + '：' + b.count + ' 条" style="flex:1;display:flex;flex-direction:column;justify-content:flex-end;align-items:center;gap:2px;">' +
            '<div style="width:100%;height:' + h + 'px;background:' + color + '99;border-radius:2px 2px 0 0;"></div>' +
            '<div style="font-size:9px;color:var(--text-muted);">' + b.count + '</div>' +
        '</div>';
    }).join('');
    return '<div style="margin-bottom:8px;padding:10px;border:1px solid ' + (weak ? '#fed7aa' : '#bbf7d0') + ';border-radius:8px;background:' + (weak ? '#fffbeb' : '#f0fdf4') + ';font-size:12px;">' +
        '<div style="font-weight:700;color:' + color + ';margin-bottom:6px;">全部候选向量分分布（' + dist.count + ' 条）</div>' +
        '<div style="color:var(--text-muted);font-family:ui-monospace,monospace;line-height:1.7;">' +
            '最低 ' + dist.min + ' · 中位 ' + dist.p50 + ' · p90 ' + dist.p90 + ' · p99 ' + dist.p99 + ' · 最高 ' + dist.max + '<br>' +
            '全域极差 ' + dist.spread + ' · 最高分超出中位 <b style="color:' + color + ';">' + dist.top_gap + '</b>' +
        '</div>' +
        (bars ? '<div style="display:flex;gap:2px;align-items:flex-end;margin-top:8px;height:58px;">' + bars + '</div>' +
            '<div style="display:flex;justify-content:space-between;font-size:10px;color:var(--text-muted);">' +
            '<span>' + dist.min + '</span><span>' + dist.max + '</span></div>' : '') +
        (weak
            ? '<div style="margin-top:6px;color:#b45309;">最高分只比中位高 ' + dist.top_gap + '：向量分在这批数据上区分力很弱，绝对阈值挡不住不相关的记忆。</div>'
            : '<div style="margin-top:6px;color:#047857;">最高分明显高于中位，向量分有区分力。</div>') +
    '</div>';
}

function mpDebugSummaryHtml(data) {
    const s = data.scoring || {};
    const total = Number(data.count || 0);
    const pinned = Number(data.pinned_count || 0);
    const act = Number(data.activation_count || 0);
    const searched = Math.max(0, total - pinned - act);
    const chip = (text, color) => '<span style="display:inline-block;padding:3px 9px;border-radius:999px;background:' + color + '18;color:' + color + ';font-size:12px;font-weight:700;margin-right:6px;">' + mpEsc(text) + '</span>';
    return '<div style="margin-bottom:10px;">' +
        '<div style="font-weight:700;margin-bottom:8px;">实际注入 ' + total + ' 条</div>' +
        '<div style="margin-bottom:8px;">' +
            chip('检索命中 ' + searched, '#2563eb') +
            (act ? chip('扩散激活 ' + act, '#7c3aed') : '') +
            (pinned ? chip('便利贴 ' + pinned, '#b45309') : '') +
        '</div>' +
        mpDebugVectorDistHtml(data.vector_distribution) +
        '<details><summary style="cursor:pointer;font-size:12px;color:var(--primary-color);">当前打分参数</summary>' +
        '<div style="margin-top:6px;padding:10px;background:#f8fafc;border-radius:8px;font-size:12px;color:var(--text-muted);font-family:ui-monospace,monospace;line-height:1.8;">' +
            '向量权重 ' + s.vector_weight + ' / 关键词权重 ' + s.bm25_weight + '<br>' +
            '相似度闸门 ' + (Number(s.vector_min_sim) > 0 ? s.vector_min_sim + '（低于此值不进候选池）' : '已关闭') + '<br>' +
            '候选池上限 ' + s.candidate_pool + ' 条/路<br>' +
            '扩散衰减 ' + s.activation_decay + ' / 新近度每小时 ×' + s.recency_decay +
        '</div></details>' +
    '</div>';
}

async function debugRetrieveMemoryPalace() {
    const queryEl = document.getElementById('mpDebugQuery');
    const limitEl = document.getElementById('mpDebugLimit');
    const roomEl = document.getElementById('mpDebugRoom');
    const resultEl = document.getElementById('mpDebugResult');
    const query = (queryEl?.value || '').trim();
    if (!query) {
        mpMsg('请输入调试 query', 'error');
        return;
    }
    if (resultEl) {
        resultEl.style.display = 'block';
        resultEl.innerHTML = '<div style="color:var(--text-muted);">召回中...</div>';
    }
    try {
        const resp = await fetch('/api/memory-palace/debug-retrieve', {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({
                query,
                limit: (limitEl?.value || '').trim() ? Number(limitEl.value) : null,
                room: roomEl?.value || '',
                messages: [{role: 'user', content: query}]
            })
        });
        const data = await resp.json();
        if (data.error) throw new Error(data.error);
        const nodes = data.nodes || [];
        const cards = nodes.map((node, idx) => mpDebugNodeCardHtml(node, idx, data)).join('');
        if (resultEl) {
            resultEl.innerHTML = mpDebugSummaryHtml(data) +
                '<details style="margin-bottom:10px;"><summary style="cursor:pointer;color:var(--primary-color);">查看注入 Markdown</summary>' +
                '<pre style="white-space:pre-wrap;background:#f8fafc;border:1px solid var(--border-color);border-radius:10px;padding:10px;margin-top:8px;max-height:260px;overflow:auto;">' + mpEsc(data.markdown || '') + '</pre></details>' +
                (cards || '<div style="color:var(--text-muted);">没有命中记忆。</div>');
        }
        mpMsg('✅ 调试召回完成：命中 ' + Number(data.count || 0) + ' 条');
    } catch (e) {
        mpMsg('调试召回失败：' + e.message, 'error');
        if (resultEl) resultEl.innerHTML = '<div style="color:#dc2626;">' + mpEsc(e.message) + '</div>';
    }
}

function initMemoryPalacePage() {
    initMemoryPalaceInteractions();
    document.querySelectorAll('.nav-item[data-section=\"memory-palace\"]').forEach(item => {
        item.addEventListener('click', () => {  setTimeout(loadMemoryPalace, 0); });
    });
    if (document.getElementById('section-memory-palace')?.classList.contains('active')) {
        loadMemoryPalace();
    }
}

document.addEventListener('DOMContentLoaded', initMemoryPalacePage);

let _mpBackfillRunning = false;
let _mpBackfillPollTimer = null;

function setMemoryPalaceBackfillButton(running) {
    const btn = document.getElementById('mpBackfillBtn');
    if (!btn) return;
    btn.disabled = !!running;
    btn.textContent = running ? '补全中...' : '补全缺失向量';
}

function showMemoryPalaceBackfillStatus(text, type) {
    mpMsg(text || '', type);
}


async function showMemoryPalaceVectorStats() {
    const btn = document.getElementById('mpVectorStatsBtn');
    if (btn) {
        btn.disabled = true;
        btn.textContent = '查询中...';
    }
    showMemoryPalaceBackfillStatus('正在查询当前向量数量...');
    try {
        const resp = await fetch('/api/memory-palace/vector-stats');
        const data = await resp.json();
        if (data.error) throw new Error(data.error);
        // pgvector 列的填充情况：进了列的检索走数据库，没进的每次都要在
        // Python 里解析 JSON + 算余弦（慢，而且会占住事件循环）。
        const filled = data.pgvector_filled || 0;
        const pending = data.pgvector_pending || 0;
        let vectorLine = '';
        if (filled > 0 && pending === 0) {
            vectorLine = '；🚀 数据库检索：全部 ' + filled + ' 条已就绪';
        } else if (filled > 0) {
            vectorLine = '；⚠️ 数据库检索：' + filled + ' 条已就绪，' +
                         pending + ' 条仍走慢速计算（点「补全缺失向量」可修复）';
        } else if (data.total_vectors > 0) {
            vectorLine = '；⚠️ 数据库检索未启用，全部走慢速计算';
        }

        showMemoryPalaceBackfillStatus(
            '📊 当前向量：有效节点 ' + (data.active_nodes || 0) +
            ' 条，有效向量 ' + (data.total_vectors || 0) +
            ' 条，缺失/空向量 ' + (data.missing_vectors || 0) +
            ' 条；归档节点 ' + (data.archived_nodes || 0) +
            ' 条，归档向量 ' + (data.archived_vectors || 0) +
            ' 条，孤儿向量 ' + (data.orphan_vectors || 0) + ' 条' +
            vectorLine
        );
    } catch (e) {
        showMemoryPalaceBackfillStatus('❌ 查询向量数量失败：' + e.message, 'error');
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.textContent = '查看向量数';
        }
    }
}


async function clearArchivedMemoryPalaceVectors() {
    if (!confirm('确定清除已归档记忆的向量吗？\n\n这不会删除记忆本体，但归档记忆如果恢复，可能需要重新补向量。')) return;
    const btn = document.getElementById('mpClearArchivedVectorsBtn');
    if (btn) {
        btn.disabled = true;
        btn.textContent = '清理中...';
    }
    showMemoryPalaceBackfillStatus('正在清除已归档记忆的向量...');
    try {
        const resp = await fetch('/api/memory-palace/vectors/clear-archived', {
            method: 'POST',
            headers: {'Content-Type':'application/json'},
            body: JSON.stringify({})
        });
        const data = await resp.json();
        if (data.error || data.status === 'error') throw new Error(data.error || '清理失败');
        showMemoryPalaceBackfillStatus('✅ 已清除归档向量 ' + (data.deleted || 0) + ' 条。剩余归档向量 ' + (data.after || 0) + ' 条。');
    } catch (e) {
        showMemoryPalaceBackfillStatus('❌ 清除归档向量失败：' + e.message, 'error');
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.textContent = '清除归档向量';
        }
    }
}

async function backfillMemoryPalaceEmbeddings() {
    if (_mpBackfillRunning) return;
    if (_mpBackfillPollTimer) {
        clearTimeout(_mpBackfillPollTimer);
        _mpBackfillPollTimer = null;
    }
    _mpBackfillRunning = true;
    setMemoryPalaceBackfillButton(true);
    showMemoryPalaceBackfillStatus('正在检查缺失向量...');
    try {
        const resp = await fetch('/api/memory-palace/backfill-embeddings', {
            method:'POST',
            headers:{'Content-Type':'application/json'},
            body:JSON.stringify({})
        });
        const data = await resp.json();
        if (data.error) throw new Error(data.error);
        if (data.status === 'done') {
            const st = data.stats || {};
            showMemoryPalaceBackfillStatus('✅ ' + (data.message || ('向量索引完整：有效节点 ' + (st.active_nodes || 0) + ' 条，向量 ' + (st.total_vectors || 0) + ' 条，缺失 ' + (st.missing_vectors || 0) + ' 条')));
            _mpBackfillRunning = false;
            setMemoryPalaceBackfillButton(false);
            return;
        }

        showMemoryPalaceBackfillStatus('⏳ ' + (data.message || ('开始补全向量，共 ' + (data.total || 0) + ' 个节点待处理')));
        const poll = async () => {
            try {
                const r = await fetch('/api/memory-palace/backfill-embeddings/status');
                const s = await r.json();
                if (s.error) {
                    showMemoryPalaceBackfillStatus('❌ 向量补全失败：' + s.error, 'error');
                    _mpBackfillRunning = false;
                    setMemoryPalaceBackfillButton(false);
                    return;
                }
                if (s.running) {
                    showMemoryPalaceBackfillStatus('⏳ ' + (s.message || ('正在补全向量：' + (s.done || 0) + '/' + (s.total || 0))));
                    _mpBackfillPollTimer = setTimeout(poll, 1500);
                    return;
                }
                const doneMsg = s.message || ('向量补全完成：新增 ' + (s.inserted || 0) + ' 条，跳过/已有 ' + (s.skipped || 0) + ' 条，失败 ' + (s.failed || 0) + ' 条');
                showMemoryPalaceBackfillStatus((s.failed || 0) > 0 ? ('⚠️ ' + doneMsg) : ('✅ ' + doneMsg), (s.failed || 0) > 0 ? 'error' : undefined);
                _mpBackfillRunning = false;
                setMemoryPalaceBackfillButton(false);
                await loadMemoryPalace();
            } catch(e) {
                showMemoryPalaceBackfillStatus('❌ 查询补全进度失败：' + e.message, 'error');
                _mpBackfillRunning = false;
                setMemoryPalaceBackfillButton(false);
            }
        };
        _mpBackfillPollTimer = setTimeout(poll, 800);
    } catch(e) {
        showMemoryPalaceBackfillStatus('❌ 向量补全失败：' + e.message, 'error');
        _mpBackfillRunning = false;
        setMemoryPalaceBackfillButton(false);
    }
}
window.toggleMemoryPalaceEventBoxes = toggleMemoryPalaceEventBoxes;
window.toggleMemoryPalaceTools = toggleMemoryPalaceTools;
