(function () {
    'use strict';

    const SCRIPT_NAME = '诡秘战斗世界书 · 云端一键更新';
    const SCRIPT_VERSION = '1.2.3';
    const QUICK_UPDATE_BTN = '⚡ 一键更新战斗书';
    const SETTINGS_BTN = '⚙️ 战斗书设置';
    const API_NAME = '__LOTM_COMBAT_WB_UPDATER__';
    const LOADER_NAME = '__LOTM_COMBAT_SCRIPT_LOADER__';
    const BRIDGE_NAME = '__LOTM_COMBAT_TH_BRIDGE__';
    const STORAGE_KEY = 'lotm_combat_wb_updater_cfg_v1';
    const PANEL_ID = 'lotm-combat-wb-updater-modal';
    const STYLE_ID = 'lotm-combat-wb-updater-style';
    const FALLBACK_BTN_ID = 'lotm-combat-wb-updater-fab';

    const DEFAULT_REPO_SLUG = 'lushanglin4-glitch/lotm-combat';
    const FIXED_BOOK_NAME = '源堡×命定_复杂正文战斗移植包';
    const DEFAULT_CLOUD_FILE = '源堡×命定_复杂正文战斗移植包.json';
    const DEFAULT_MANIFEST_FILE = 'version.json';
    const BOOK_MATCH_RE = /^源堡[×xX*·\s]*命定_复杂正文战斗移植包/i;

    const INSTANCE_ID = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

    let initialized = false;
    let unloaded = false;
    let isBusy = false;
    const uiStops = [];
    const lifecycleStops = [];

    const DEFAULT_CFG = {
        sourceInput: DEFAULT_REPO_SLUG,
        branch: 'main',
        subDir: '',
        unifyFixedName: true,
        preserveToggles: true,
        autoBindGlobal: true,
        checkOnStartup: false,
        autoUpdateScript: true,
        lastKnownRemoteVer: '',
        lastSyncAt: '',
    };

    let cfg = { ...DEFAULT_CFG };

    function getRootWindow() {
        try {
            if (window.parent && window.parent !== window && window.parent.document) {
                return window.parent;
            }
        } catch (_) {}
        return window;
    }

    function getHostDocument() {
        return getRootWindow().document || document;
    }

    function getScriptBridge() {
        const root = getRootWindow();
        return window.__LOTM_TH_SCRIPT_SCOPE__ || root[BRIDGE_NAME] || {};
    }

    function getTH() {
        const root = getRootWindow();
        const bridge = getScriptBridge();
        const th = bridge.TavernHelper || root.TavernHelper || window.TavernHelper || {};
        const pick = (name) => {
            if (typeof bridge[name] === 'function') return bridge[name];
            if (typeof window[name] === 'function') return window[name].bind(window);
            if (typeof th[name] === 'function') return th[name].bind(th);
            if (typeof root[name] === 'function') return root[name].bind(root);
            return null;
        };
        return {
            getWorldbookNames: pick('getWorldbookNames'),
            getWorldbook: pick('getWorldbook'),
            createOrReplaceWorldbook: pick('createOrReplaceWorldbook'),
            createWorldbook: pick('createWorldbook'),
            replaceWorldbook: pick('replaceWorldbook'),
            deleteWorldbook: pick('deleteWorldbook'),
            updateWorldbookWith: pick('updateWorldbookWith'),
            createWorldbookEntries: pick('createWorldbookEntries'),
            deleteWorldbookEntries: pick('deleteWorldbookEntries'),
            getGlobalWorldbookNames: pick('getGlobalWorldbookNames'),
            rebindGlobalWorldbooks: pick('rebindGlobalWorldbooks'),
            getCharWorldbookNames: pick('getCharWorldbookNames'),
            rebindCharWorldbooks: pick('rebindCharWorldbooks'),
            getChatWorldbookName: pick('getChatWorldbookName'),
            replaceScriptButtons: pick('replaceScriptButtons'),
            appendInexistentScriptButtons: pick('appendInexistentScriptButtons'),
            getButtonEvent: pick('getButtonEvent'),
            eventOn: pick('eventOn'),
            triggerSlash: pick('triggerSlash'),
        };
    }

    function notify(level, msg, title = '战斗世界书更新') {
        const root = getRootWindow();
        const t = root.toastr || window.toastr;
        if (t && typeof t[level] === 'function') {
            t[level](msg, title, { timeOut: 4200 });
        } else {
            console.log(`[${title}][${level}] ${msg}`);
        }
    }

    function escHtml(str) {
        return String(str ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function loadCfg() {
        try {
            const raw = getRootWindow().localStorage.getItem(STORAGE_KEY);
            if (raw) {
                const parsed = JSON.parse(raw);
                if (parsed && typeof parsed === 'object') {
                    cfg = { ...DEFAULT_CFG, ...parsed };
                }
            }
        } catch (_) {}
        if (!String(cfg.sourceInput || '').trim()) {
            cfg.sourceInput = DEFAULT_REPO_SLUG;
        } else {
            // 自动将纯 https://github.com/owner/repo.git 规范化为 owner/repo 简写，兼容旧版启动壳缓存
            const ghRepoOnly = /^https?:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/i.exec(cfg.sourceInput.trim());
            if (ghRepoOnly) {
                cfg.sourceInput = `${ghRepoOnly[1]}/${ghRepoOnly[2]}`;
                saveCfg();
            }
        }
        if (!String(cfg.branch || '').trim()) {
            cfg.branch = 'main';
        }
        if (typeof cfg.autoUpdateScript !== 'boolean') {
            cfg.autoUpdateScript = true;
        }
    }

    function saveCfg() {
        try {
            getRootWindow().localStorage.setItem(STORAGE_KEY, JSON.stringify(cfg));
        } catch (_) {}
    }

    function parseVerNums(verStr) {
        const m = String(verStr ?? '').match(/\d+/g);
        return m ? m.map(Number) : [0];
    }

    function compareVersions(a, b) {
        const pa = parseVerNums(a);
        const pb = parseVerNums(b);
        const len = Math.max(pa.length, pb.length);
        for (let i = 0; i < len; i++) {
            const va = pa[i] || 0;
            const vb = pb[i] || 0;
            if (va > vb) return 1;
            if (va < vb) return -1;
        }
        return 0;
    }

    function extractVersionFromRawStBook(rawData, fallbackBookName = '') {
        const entries = rawData?.entries || {};
        const u0 = entries['0'] || Object.values(entries).find(e => Number(e?.uid) === 0) || {};
        for (const text of [u0.comment, u0.content, fallbackBookName]) {
            const m = /v(\d+(?:\.\d+)+)/i.exec(String(text ?? ''));
            if (m) return m[1];
        }
        return '';
    }

    function extractVersionFromThEntries(thEntries, fallbackBookName = '') {
        if (Array.isArray(thEntries)) {
            const u0 = thEntries.find(e => Number(e?.uid) === 0 || String(e?.name || e?.comment || '').includes('必读说明')) || thEntries[0];
            if (u0) {
                for (const text of [u0.name, u0.comment, u0.content, fallbackBookName]) {
                    const m = /v(\d+(?:\.\d+)+)/i.exec(String(text ?? ''));
                    if (m) return m[1];
                }
            }
        }
        const m = /v(\d+(?:\.\d+)+)/i.exec(String(fallbackBookName ?? ''));
        return m ? m[1] : '';
    }

    function buildCloudUrls(targetFileName) {
        const rawInput = String(cfg.sourceInput || DEFAULT_REPO_SLUG).trim();
        const cleanBranch = String(cfg.branch || 'main').trim() || 'main';
        const cleanSubDir = String(cfg.subDir || '').trim().replace(/^\/+|\/+$/g, '');
        const encodedFile = targetFileName.split('/').map(encodeURIComponent).join('/');
        const relPath = cleanSubDir
            ? `${cleanSubDir.split('/').map(encodeURIComponent).join('/')}/${encodedFile}`
            : encodedFile;
        const ts = Date.now();

        let owner = '';
        let repo = '';
        let branch = cleanBranch;
        let pathInRepo = relPath;

        const slugMatch = /^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?$/.exec(rawInput);
        if (slugMatch) {
            owner = slugMatch[1];
            repo = slugMatch[2];
        }

        if (!owner) {
            const ghWeb = /^https?:\/\/github\.com\/([^/]+)\/([^/#?]+?)(?:\.git)?(?:\/(tree|blob)\/([^/]+)(?:\/(.*))?)?\/?$/i.exec(rawInput);
            if (ghWeb) {
                owner = ghWeb[1];
                repo = ghWeb[2];
                if (ghWeb[4]) branch = ghWeb[4];
                const rest = (ghWeb[5] || '').replace(/^\/+|\/+$/g, '');
                if (rest) {
                    if (/\.(?:json|js)$/i.test(rest)) {
                        const dirPart = rest.includes('/') ? rest.slice(0, rest.lastIndexOf('/')) : '';
                        if (targetFileName === DEFAULT_MANIFEST_FILE || targetFileName === 'updater.js') {
                            pathInRepo = dirPart ? `${dirPart}/${encodeURIComponent(targetFileName)}` : encodeURIComponent(targetFileName);
                        } else {
                            pathInRepo = rest.split('/').map(s => encodeURIComponent(decodeURIComponent(s))).join('/');
                        }
                    } else {
                        pathInRepo = `${rest.split('/').map(s => encodeURIComponent(decodeURIComponent(s))).join('/')}/${encodedFile}`;
                    }
                }
            }
        }

        if (!owner) {
            const ghRaw = /^https?:\/\/raw\.githubusercontent\.com\/([^/]+)\/([^/]+)\/([^/]+)\/(.+?)(?:\?.*)?$/i.exec(rawInput);
            if (ghRaw) {
                owner = ghRaw[1];
                repo = ghRaw[2];
                branch = ghRaw[3];
                const rest = ghRaw[4].replace(/^\/+|\/+$/g, '');
                const dirPart = rest.includes('/') ? rest.slice(0, rest.lastIndexOf('/')) : '';
                if (targetFileName === DEFAULT_MANIFEST_FILE || targetFileName === 'updater.js') {
                    pathInRepo = dirPart ? `${dirPart}/${encodeURIComponent(targetFileName)}` : encodeURIComponent(targetFileName);
                } else {
                    pathInRepo = rest.split('/').map(s => encodeURIComponent(decodeURIComponent(s))).join('/');
                }
            }
        }

        if (owner && repo) {
            const rawBase = `https://raw.githubusercontent.com/${owner}/${repo}/${encodeURIComponent(branch)}/${pathInRepo}`;
            return [
                { label: 'GitHub Raw 直连', url: `${rawBase}?t=${ts}` },
                { label: '国内镜像 1 (ghfast)', url: `https://ghfast.top/${rawBase}?t=${ts}` },
                { label: '国内镜像 2 (gh-proxy)', url: `https://gh-proxy.com/${rawBase}?t=${ts}` },
                { label: 'jsDelivr 全球 CDN', url: `https://cdn.jsdelivr.net/gh/${owner}/${repo}@${encodeURIComponent(branch)}/${pathInRepo}?t=${ts}` },
            ];
        }

        if (/^https?:\/\//i.test(rawInput)) {
            if (targetFileName === DEFAULT_MANIFEST_FILE && /\.json(?:\?.*)?$/i.test(rawInput) && !/version\.json/i.test(rawInput)) {
                return [];
            }
            const sep = rawInput.includes('?') ? '&' : '?';
            return [{ label: '自定义云端直链', url: `${rawInput}${sep}t=${ts}` }];
        }

        throw new Error('无法识别云端地址格式：请填写「GitHub用户名/仓库名」或以 https:// 开头的完整链接。');
    }

    async function fetchJsonWithFailover(candidates, timeoutMs = 8500) {
        const errors = [];
        for (const item of candidates) {
            const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
            const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
            const t0 = Date.now();
            try {
                const resp = await fetch(item.url, {
                    method: 'GET',
                    cache: 'no-store',
                    signal: ctrl ? ctrl.signal : undefined,
                });
                if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
                const text = await resp.text();
                const parsed = JSON.parse(text);
                return { data: parsed, lineLabel: item.label, ms: Date.now() - t0, url: item.url };
            } catch (err) {
                const reason = err?.name === 'AbortError' ? '连接超时' : (err?.message || String(err));
                errors.push(`${item.label}: ${reason}`);
            } finally {
                if (timer) clearTimeout(timer);
            }
        }
        throw new Error(`所有云端线路均拉取失败：\n${errors.join('；')}`);
    }

    function validateCombatWorldbook(rawData) {
        if (!rawData || typeof rawData !== 'object' || !rawData.entries || typeof rawData.entries !== 'object') {
            throw new Error('文件不是合法的 SillyTavern 世界书格式（缺少 entries 对象）');
        }
        const entryList = Object.values(rawData.entries);
        if (entryList.length < 40) {
            throw new Error(`世界书条目数量异常（仅 ${entryList.length} 条，预期至少 40 条），已拦截覆盖以防坏档`);
        }
        const hasCoreProtocol = entryList.some(e =>
            String(e?.comment || '').includes('[诡秘战斗][核心]复杂正文战斗协议')
        );
        if (!hasCoreProtocol) {
            throw new Error('未检测到「[诡秘战斗][核心]复杂正文战斗协议」条目，请确认该文件是否为本战斗世界书');
        }
        for (const e of entryList) {
            const c = String(e?.content ?? '');
            if (c.includes('</summary>')) {
                throw new Error(`检测到条目「${e?.comment || e?.uid}」含有未留空格的 </summary>，在天使酱预设下会被过滤为 0 token，已拦截`);
            }
        }
        return true;
    }

    async function inspectLocalState() {
        const th = getTH();
        const allNames = (th.getWorldbookNames ? th.getWorldbookNames() : []) || [];
        const matchedBooks = allNames.filter(n => n === FIXED_BOOK_NAME || BOOK_MATCH_RE.test(String(n || '')));
        const globalBound = (th.getGlobalWorldbookNames ? th.getGlobalWorldbookNames() : []) || [];
        let charBound = { primary: null, additional: [] };
        try {
            if (th.getCharWorldbookNames) {
                const res = th.getCharWorldbookNames('current');
                if (res && typeof res === 'object') {
                    charBound = {
                        primary: res.primary || null,
                        additional: Array.isArray(res.additional) ? res.additional : [],
                    };
                }
            }
        } catch (_) {}

        const activeGlobalMatches = matchedBooks.filter(n => globalBound.includes(n));
        const activeCharMatches = matchedBooks.filter(n => charBound.primary === n || charBound.additional.includes(n));

        const primaryRefBook =
            (activeGlobalMatches.includes(FIXED_BOOK_NAME) && FIXED_BOOK_NAME) ||
            activeGlobalMatches[0] ||
            activeCharMatches[0] ||
            (matchedBooks.includes(FIXED_BOOK_NAME) && FIXED_BOOK_NAME) ||
            matchedBooks[matchedBooks.length - 1] ||
            '';

        let localVersion = '';
        let uid1Enabled = true;
        let uid2Enabled = true;
        let uid2IsLegacyDefaultOff = false;
        let multiActEnabled = true;
        let hasMultiActEntry = false;
        let ecchiEnabled = true;
        let hasEcchiEntry = false;
        let maleSbEnabled = false;
        let hasMaleSbEntry = false;

        if (primaryRefBook && th.getWorldbook) {
            try {
                const entries = await th.getWorldbook(primaryRefBook);
                localVersion = extractVersionFromThEntries(entries, primaryRefBook);
                const e1 = entries.find(e => String(e?.name || e?.comment || '').includes('[诡秘战斗][内核]'));
                const e2 = entries.find(e => String(e?.name || e?.comment || '').includes('[诡秘战斗][开关][二维战场坐标]'));
                const e47 = entries.find(e => String(e?.name || e?.comment || '').includes('[诡秘战斗][开关][多行动高节奏模式]'));
                const e48 = entries.find(e => String(e?.name || e?.comment || '').includes('[诡秘战斗][开关][欢愉性斗扩展]'));
                const e82 = entries.find(e => String(e?.name || e?.comment || '').includes('[诡秘战斗][开关][男性春宵状态栏]'));
                if (e1 && typeof e1.enabled === 'boolean') uid1Enabled = e1.enabled;
                if (e2 && typeof e2.enabled === 'boolean') {
                    uid2Enabled = e2.enabled;
                    // v2.5 时代 UID 2 出厂为「默认关闭=一维轴线」，升级到 v3.x 时应自动升级为新版默认二维网格
                    if (!e2.enabled && /默认关闭/.test(String(e2?.name || e2?.comment || ''))) {
                        uid2IsLegacyDefaultOff = true;
                    }
                }
                if (e47 && typeof e47.enabled === 'boolean') {
                    hasMultiActEntry = true;
                    multiActEnabled = e47.enabled;
                }
                if (e48 && typeof e48.enabled === 'boolean') {
                    hasEcchiEntry = true;
                    ecchiEnabled = e48.enabled;
                }
                if (e82 && typeof e82.enabled === 'boolean') {
                    hasMaleSbEntry = true;
                    maleSbEnabled = e82.enabled;
                }
            } catch (_) {}
        }

        const oldExtraBooks = matchedBooks.filter(n => n !== FIXED_BOOK_NAME);

        return {
            allNames,
            matchedBooks,
            oldExtraBooks,
            globalBound,
            charBound,
            activeGlobalMatches,
            activeCharMatches,
            primaryRefBook,
            localVersion,
            uid1Enabled,
            uid2Enabled,
            uid2IsLegacyDefaultOff,
            multiActEnabled,
            hasMultiActEntry,
            ecchiEnabled,
            hasEcchiEntry,
            maleSbEnabled,
            hasMaleSbEntry,
        };
    }

    function convertRawStToThEntries(rawStData, scanDepthNullToken = 'same_as_global') {
        const list = Object.values(rawStData.entries || {}).sort((a, b) => Number(a?.uid ?? 0) - Number(b?.uid ?? 0));
        const logicMap = { 0: 'and_any', 1: 'not_all', 2: 'not_any', 3: 'and_all' };
        const roleMap = { 0: 'system', 1: 'user', 2: 'assistant' };
        return list.map((e, idx) => {
            const posNum = Number(e.position ?? 0);
            const posType =
                posNum === 0 ? 'before_character_definition' :
                posNum === 1 ? 'after_character_definition' :
                posNum === 2 ? 'before_author_note' :
                posNum === 3 ? 'after_author_note' :
                posNum === 5 ? 'before_example_messages' :
                posNum === 6 ? 'after_example_messages' : 'at_depth';
            return {
                uid: Number.isFinite(Number(e.uid)) ? Number(e.uid) : idx,
                name: String(e.comment ?? ''),
                content: String(e.content ?? ''),
                enabled: !Boolean(e.disable),
                strategy: {
                    type: e.constant ? 'constant' : 'selective',
                    keys: Array.isArray(e.key) ? [...e.key] : [],
                    keys_secondary: {
                        logic: logicMap[Number(e.selectiveLogic ?? 0)] || 'and_any',
                        keys: Array.isArray(e.keysecondary) ? [...e.keysecondary] : [],
                    },
                    scan_depth: Number.isFinite(Number(e.scanDepth)) && e.scanDepth !== null
                        ? Number(e.scanDepth)
                        : scanDepthNullToken,
                },
                position: {
                    type: posType,
                    role: roleMap[Number(e.role ?? 0)] || 'system',
                    depth: Number.isFinite(Number(e.depth)) ? Number(e.depth) : 4,
                    order: Number.isFinite(Number(e.order)) ? Number(e.order) : 100,
                },
                probability: Number.isFinite(Number(e.probability)) ? Number(e.probability) : 100,
                recursion: {
                    prevent_incoming: Boolean(e.excludeRecursion),
                    prevent_outgoing: Boolean(e.preventRecursion),
                    delay_until: e.delayUntilRecursion ? 1 : null,
                },
                effect: {
                    sticky: Number(e.sticky) > 0 ? Number(e.sticky) : null,
                    cooldown: Number(e.cooldown) > 0 ? Number(e.cooldown) : null,
                    delay: Number(e.delay) > 0 ? Number(e.delay) : null,
                },
            };
        });
    }

    async function enableBookGlobally(targetBookName, replaceOldMatches = true) {
        const th = getTH();
        const root = getRootWindow();
        if (th.getGlobalWorldbookNames && th.rebindGlobalWorldbooks) {
            const curGlobal = th.getGlobalWorldbookNames() || [];
            const nextGlobal = [];
            for (const name of curGlobal) {
                const mapped = (replaceOldMatches && BOOK_MATCH_RE.test(name)) ? targetBookName : name;
                if (!nextGlobal.includes(mapped)) nextGlobal.push(mapped);
            }
            if (!nextGlobal.includes(targetBookName)) nextGlobal.push(targetBookName);
            await th.rebindGlobalWorldbooks(nextGlobal);
            const after = th.getGlobalWorldbookNames() || [];
            if (after.includes(targetBookName)) return true;
        }
        // STScript /world 官方命令兜底（兼容任何未暴露 rebindGlobalWorldbooks 的宿主版本）
        const slashCmd = `/world state=on "${targetBookName.replace(/"/g, '')}"`;
        if (th.triggerSlash) {
            await th.triggerSlash(slashCmd);
            return true;
        }
        const execSlash = root.SillyTavern?.getContext?.()?.executeSlashCommandsWithOptions;
        if (typeof execSlash === 'function') {
            await execSlash(slashCmd, { handleParserErrors: false });
            return true;
        }
        return false;
    }

    async function toggleFeatureSwitch(kind) {
        if (isBusy) return;
        const st = await inspectLocalState();
        if (!st.primaryRefBook) {
            notify('warning', '请先更新或导入战斗世界书后再切换功能开关。');
            return;
        }
        const th = getTH();
        if (!th.updateWorldbookWith) {
            notify('error', '当前双马尾版本未暴露 updateWorldbookWith 接口。');
            return;
        }
        isBusy = true;
        try {
            if (kind === 'dim') {
                const nextState = !st.uid2Enabled;
                await th.updateWorldbookWith(st.primaryRefBook, (wb) => wb.map(e =>
                    String(e?.name || e?.comment || '').includes('[诡秘战斗][开关][二维战场坐标]')
                        ? { ...e, enabled: nextState }
                        : e
                ));
                notify('success', `已切换为：${nextState ? '二维网格战场 (2D)' : '一维轴线战场 (1D)'}`);
            } else if (kind === 'multi') {
                if (!st.hasMultiActEntry) {
                    notify('info', '当前本地世界书尚未升至 v3.3，请先点「⚡ 立即更新世界书」！');
                    return;
                }
                const nextState = !st.multiActEnabled;
                await th.updateWorldbookWith(st.primaryRefBook, (wb) => wb.map(e =>
                    String(e?.name || e?.comment || '').includes('[诡秘战斗][开关][多行动高节奏模式]')
                        ? { ...e, enabled: nextState }
                        : e
                ));
                notify('success', `已切换为：${nextState ? '阶梯多动高节奏 (半神2攻2动/天使3攻2动)' : '标准单动 (全员1攻1动)'}`);
            } else if (kind === 'ecchi') {
                if (!st.hasEcchiEntry) {
                    notify('info', '当前本地世界书尚未升至 v3.5，请先点「⚡ 立即更新世界书」！');
                    return;
                }
                const nextState = !st.ecchiEnabled;
                await th.updateWorldbookWith(st.primaryRefBook, (wb) => wb.map(e => {
                    const nm = String(e?.name || e?.comment || '');
                    if (nm.includes('[诡秘战斗][开关][欢愉性斗扩展]') || nm.includes('[诡秘性斗]')) {
                        return { ...e, enabled: nextState };
                    }
                    return e;
                }));
                notify('success', `欢愉性斗扩展已${nextState ? '开启 (亲密涩涩时自动启用)' : '关闭 (连同32途径性斗专条一并停用)'}`);
            } else if (kind === 'male') {
                if (!st.hasMaleSbEntry) {
                    notify('info', '当前本地世界书尚未升至 v3.5，请先点「⚡ 立即更新世界书」！');
                    return;
                }
                const nextState = !st.maleSbEnabled;
                await th.updateWorldbookWith(st.primaryRefBook, (wb) => wb.map(e =>
                    String(e?.name || e?.comment || '').includes('[诡秘战斗][开关][男性春宵状态栏]')
                        ? { ...e, enabled: nextState }
                        : e
                ));
                notify('success', `男性春宵状态栏已${nextState ? '开启 (涩涩时一并显示在场男性状态栏)' : '关闭 (仅显示女性角色状态栏)'}`);
            }
            await refreshPanelStatus();
        } catch (err) {
            notify('error', `切换功能开关失败：${err?.message || err}`);
        } finally {
            isBusy = false;
        }
    }

    async function applyWorldbookUpdate(rawStInput, sourceDesc) {
        validateCombatWorldbook(rawStInput);
        const cloned = JSON.parse(JSON.stringify(rawStInput));
        const newVer = extractVersionFromRawStBook(cloned, sourceDesc) || '未知版本';

        const stateBefore = await inspectLocalState();
        const th = getTH();

        // 若旧书为 v2.5 时代出厂「默认关闭」的一维状态，升至 v3.x 时自动升级开启二维网格；仅在玩家于 v2.8+ 手动关掉时才保留关闭
        const effectiveUid2Enabled = stateBefore.uid2IsLegacyDefaultOff ? true : stateBefore.uid2Enabled;
        const effectiveMultiEnabled = stateBefore.hasMultiActEntry ? stateBefore.multiActEnabled : true;
        const effectiveEcchiEnabled = stateBefore.hasEcchiEntry ? stateBefore.ecchiEnabled : true;
        const effectiveMaleSbEnabled = stateBefore.hasMaleSbEntry ? stateBefore.maleSbEnabled : false;

        if (cfg.preserveToggles && stateBefore.primaryRefBook) {
            for (const entry of Object.values(cloned.entries)) {
                const cmt = String(entry?.comment || '');
                if (cmt.includes('[诡秘战斗][内核]')) {
                    entry.disable = !stateBefore.uid1Enabled;
                } else if (cmt.includes('[诡秘战斗][开关][二维战场坐标]')) {
                    entry.disable = !effectiveUid2Enabled;
                } else if (cmt.includes('[诡秘战斗][开关][多行动高节奏模式]')) {
                    entry.disable = !effectiveMultiEnabled;
                } else if (cmt.includes('[诡秘战斗][开关][欢愉性斗扩展]') || cmt.includes('[诡秘性斗]')) {
                    entry.disable = !effectiveEcchiEnabled;
                } else if (cmt.includes('[诡秘战斗][开关][男性春宵状态栏]')) {
                    entry.disable = !effectiveMaleSbEnabled;
                }
            }
        }

        const targetBookName = cfg.unifyFixedName
            ? FIXED_BOOK_NAME
            : (stateBefore.primaryRefBook || FIXED_BOOK_NAME);

        let writeEngine = '';
        let scanDepthDefault = 'same_as_global';
        if (stateBefore.primaryRefBook && th.getWorldbook) {
            try {
                const sample = await th.getWorldbook(stateBefore.primaryRefBook);
                const s0 = sample.find(x => Number(x?.uid) === 0);
                if (s0 && s0.strategy && s0.strategy.scan_depth === null) {
                    scanDepthDefault = null;
                }
            } catch (_) {}
        }
        const thEntries = convertRawStToThEntries(cloned, scanDepthDefault);

        // Tier 1（主力全端兼容通道）：直接通过双马尾顶层接口写入（避免在子 iframe 内动态 import world-info.js 引发 iOS WebKit 循环依赖 TDZ 报错）
        let wroteOk = false;
        let lastWriteErr = null;
        try {
            if (th.createOrReplaceWorldbook) {
                await th.createOrReplaceWorldbook(targetBookName, thEntries);
                writeEngine = 'TavernHelper.createOrReplaceWorldbook';
                wroteOk = true;
            } else if (th.replaceWorldbook) {
                const exists = (th.getWorldbookNames?.() || []).includes(targetBookName);
                if (!exists && th.createWorldbook) {
                    await th.createWorldbook(targetBookName, thEntries);
                } else {
                    await th.replaceWorldbook(targetBookName, thEntries);
                }
                writeEngine = 'TavernHelper.replaceWorldbook';
                wroteOk = true;
            } else if (th.deleteWorldbookEntries && th.createWorldbookEntries) {
                const exists = (th.getWorldbookNames?.() || []).includes(targetBookName);
                if (!exists && th.createWorldbook) {
                    await th.createWorldbook(targetBookName, []);
                }
                await th.deleteWorldbookEntries(targetBookName, () => true);
                await th.createWorldbookEntries(targetBookName, thEntries);
                writeEngine = 'TavernHelper.createWorldbookEntries';
                wroteOk = true;
            }
        } catch (thErr) {
            lastWriteErr = thErr;
            console.warn('[战斗世界书更新] TavernHelper 写入异常，尝试后端直写兜底:', thErr);
        }

        // Tier 2（后端 REST API 兜底，不动态 import 任何前端循环模块）
        if (!wroteOk) {
            const ctx = getRootWindow().SillyTavern?.getContext?.();
            if (ctx?.getRequestHeaders) {
                const resp = await fetch('/api/worldinfo/edit', {
                    method: 'POST',
                    headers: ctx.getRequestHeaders(),
                    body: JSON.stringify({ name: targetBookName, data: cloned }),
                });
                if (!resp.ok) {
                    throw new Error(`写入世界书失败 (HTTP ${resp.status})${lastWriteErr ? '；原错：' + (lastWriteErr.message || lastWriteErr) : ''}`);
                }
                writeEngine = 'SillyTavern REST /api/worldinfo/edit';
                wroteOk = true;
            } else {
                throw new Error(lastWriteErr?.message || '当前酒馆环境未暴露世界书写入接口');
            }
        }

        const bindNotes = [];
        try {
            const curGlobal = (th.getGlobalWorldbookNames ? th.getGlobalWorldbookNames() : []) || [];
            const hadAnyCombatGlobal = curGlobal.some(n => n === FIXED_BOOK_NAME || BOOK_MATCH_RE.test(n));
            if (hadAnyCombatGlobal) {
                const ok = await enableBookGlobally(targetBookName, Boolean(cfg.unifyFixedName));
                if (ok) bindNotes.push('已自动将全局启用绑定平滑切换至本书');
            } else if (cfg.autoBindGlobal && stateBefore.activeCharMatches.length === 0) {
                const ok = await enableBookGlobally(targetBookName, false);
                if (ok) bindNotes.push('已在全局世界书中自动启用本书');
            }
        } catch (err) {
            console.warn('[战斗世界书更新] 迁移全局绑定异常:', err);
        }

        try {
            if (cfg.unifyFixedName && th.getCharWorldbookNames && th.rebindCharWorldbooks) {
                const curChar = th.getCharWorldbookNames('current');
                if (curChar && typeof curChar === 'object') {
                    let changed = false;
                    let nextPrimary = curChar.primary || null;
                    if (nextPrimary && BOOK_MATCH_RE.test(nextPrimary) && nextPrimary !== targetBookName) {
                        nextPrimary = targetBookName;
                        changed = true;
                    }
                    const nextAdd = [];
                    for (const name of (curChar.additional || [])) {
                        const mapped = BOOK_MATCH_RE.test(name) ? targetBookName : name;
                        if (mapped !== curChar.primary && !nextAdd.includes(mapped)) nextAdd.push(mapped);
                        if (mapped !== name) changed = true;
                    }
                    if (changed) {
                        await th.rebindCharWorldbooks('current', { primary: nextPrimary, additional: nextAdd });
                        bindNotes.push('已自动更新当前角色卡的附加世界书绑定');
                    }
                }
            }
        } catch (err) {
            console.warn('[战斗世界书更新] 迁移角色卡绑定异常:', err);
        }

        let verifiedCount = Object.keys(cloned.entries).length;
        if (th.getWorldbook) {
            try {
                const readBack = await th.getWorldbook(targetBookName);
                if (Array.isArray(readBack) && readBack.length > 0) {
                    verifiedCount = readBack.length;
                }
            } catch (_) {}
        }

        cfg.lastKnownRemoteVer = newVer;
        cfg.lastSyncAt = new Date().toLocaleString('zh-CN', { hour12: false });
        saveCfg();

        const toggleSummary = stateBefore.uid2IsLegacyDefaultOff
            ? '检测到旧版默认一维(v2.5)，已自动升级开启二维网格(2D)'
            : cfg.preserveToggles && stateBefore.primaryRefBook
                ? `二维地图开关保持：${effectiveUid2Enabled ? '开启(2D)' : '关闭(1D)'}`
                : '使用出厂默认开关(2D)';

        return {
            targetBookName,
            oldVer: stateBefore.localVersion || '未安装',
            newVer,
            verifiedCount,
            writeEngine,
            toggleSummary,
            bindNotes,
        };
    }

    async function cleanupOldVersionBooks() {
        const state = await inspectLocalState();
        if (state.oldExtraBooks.length === 0) {
            notify('info', '当前没有多余的旧版战斗世界书副本需要清理。');
            return;
        }
        const root = getRootWindow();
        const ok = root.confirm(
            `即将删除以下 ${state.oldExtraBooks.length} 本旧版副本（已收口保留「${FIXED_BOOK_NAME}」）：\n\n` +
            state.oldExtraBooks.map(n => `· ${n}`).join('\n') +
            `\n\n确定要清理它们吗？`
        );
        if (!ok) return;

        const th = getTH();
        if (th.getGlobalWorldbookNames && th.rebindGlobalWorldbooks) {
            const curG = th.getGlobalWorldbookNames() || [];
            if (curG.some(n => state.oldExtraBooks.includes(n))) {
                const cleanedG = curG.map(n => state.oldExtraBooks.includes(n) ? FIXED_BOOK_NAME : n);
                await th.rebindGlobalWorldbooks([...new Set(cleanedG)]);
            }
        }

        let deleted = 0;
        const ctx = root.SillyTavern?.getContext?.();
        for (const oldName of state.oldExtraBooks) {
            try {
                if (th.deleteWorldbook) {
                    await th.deleteWorldbook(oldName);
                    deleted++;
                } else if (ctx?.getRequestHeaders) {
                    const resp = await fetch('/api/worldinfo/delete', {
                        method: 'POST',
                        headers: ctx.getRequestHeaders(),
                        body: JSON.stringify({ name: oldName }),
                    });
                    if (resp.ok) deleted++;
                }
            } catch (e) {
                console.warn(`[战斗世界书更新] 删除旧书 ${oldName} 失败:`, e);
            }
        }
        notify('success', `已清理 ${deleted} 本旧版本世界书副本！`);
        await refreshPanelStatus();
    }

    function ensureStyles() {
        const doc = getHostDocument();
        if (doc.getElementById(STYLE_ID)) return;
        const style = doc.createElement('style');
        style.id = STYLE_ID;
        style.dataset.instanceId = INSTANCE_ID;
        style.textContent = `
#${PANEL_ID} {
  position: fixed; inset: 0; z-index: 2147483000;
  background: rgba(8, 10, 15, 0.72); backdrop-filter: blur(4px);
  display: none; align-items: center; justify-content: center;
  padding: 14px; font-family: "PingFang SC", "Microsoft YaHei", system-ui, sans-serif;
}
#${PANEL_ID}.is-open { display: flex; }
#${PANEL_ID} .lcu-card {
  width: min(570px, 96vw); max-height: 90vh; overflow-y: auto;
  background: linear-gradient(180deg, #1b1815 0%, #12100e 100%);
  color: #ebe3d5; border: 1px solid rgba(212, 175, 106, 0.42);
  border-radius: 12px; box-shadow: 0 18px 48px rgba(0, 0, 0, 0.65);
  padding: 18px 20px; box-sizing: border-box;
}
#${PANEL_ID} .lcu-hd {
  display: flex; align-items: center; justify-content: space-between;
  border-bottom: 1px solid rgba(212, 175, 106, 0.22); padding-bottom: 11px; margin-bottom: 14px;
}
#${PANEL_ID} .lcu-title {
  font-size: 16px; font-weight: 700; color: #f0d290; letter-spacing: 0.4px;
}
#${PANEL_ID} .lcu-close {
  background: transparent; border: none; color: #bfb4a3; font-size: 20px;
  cursor: pointer; line-height: 1; padding: 2px 6px; border-radius: 6px;
}
#${PANEL_ID} .lcu-close:hover { color: #fff; background: rgba(255,255,255,0.08); }
#${PANEL_ID} .lcu-stat {
  background: rgba(255, 248, 230, 0.04); border: 1px solid rgba(212, 175, 106, 0.2);
  border-radius: 8px; padding: 10px 12px; font-size: 13px; line-height: 1.65; margin-bottom: 14px;
}
#${PANEL_ID} .lcu-badge {
  display: inline-block; padding: 1px 8px; border-radius: 99px; font-size: 12px;
  background: rgba(212, 175, 106, 0.18); color: #f3d796; border: 1px solid rgba(212, 175, 106, 0.35);
}
#${PANEL_ID} .lcu-mini-btn {
  display: inline-block; padding: 1px 8px; border-radius: 5px; font-size: 11.5px; font-weight: 600;
  cursor: pointer; border: 1px solid rgba(212, 175, 106, 0.42);
  background: rgba(212, 175, 106, 0.16); color: #f5da9b; vertical-align: baseline;
}
#${PANEL_ID} .lcu-mini-btn:hover { background: rgba(212, 175, 106, 0.32); }
#${PANEL_ID} .lcu-field { margin-bottom: 11px; }
#${PANEL_ID} .lcu-label { display: block; font-size: 12.5px; color: #cfc3af; margin-bottom: 4px; }
#${PANEL_ID} .lcu-row { display: flex; gap: 8px; }
#${PANEL_ID} input[type="text"] {
  width: 100%; box-sizing: border-box; background: rgba(0, 0, 0, 0.38);
  border: 1px solid rgba(212, 175, 106, 0.3); border-radius: 7px;
  color: #f5efe6; padding: 7px 10px; font-size: 13px; outline: none;
}
#${PANEL_ID} input[type="text"]:focus { border-color: #e5be73; }
#${PANEL_ID} .lcu-checks {
  display: grid; grid-template-columns: 1fr 1fr; gap: 7px 12px;
  margin: 12px 0; font-size: 12.5px; color: #d8ccb8;
}
@media (max-width: 480px) { #${PANEL_ID} .lcu-checks { grid-template-columns: 1fr; } }
#${PANEL_ID} .lcu-checks label { display: flex; align-items: center; gap: 6px; cursor: pointer; }
#${PANEL_ID} .lcu-actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 14px; }
#${PANEL_ID} .lcu-btn {
  padding: 8px 13px; border-radius: 7px; font-size: 13px; font-weight: 600;
  cursor: pointer; border: 1px solid rgba(212, 175, 106, 0.35);
  background: rgba(212, 175, 106, 0.14); color: #f2d99d; transition: all 0.15s ease;
}
#${PANEL_ID} .lcu-btn:hover:not(:disabled) { background: rgba(212, 175, 106, 0.26); }
#${PANEL_ID} .lcu-btn.primary {
  background: linear-gradient(135deg, #c99b49 0%, #9f7329 100%);
  color: #16120c; border-color: #e2ba6d;
}
#${PANEL_ID} .lcu-btn.primary:hover:not(:disabled) { filter: brightness(1.08); }
#${PANEL_ID} .lcu-btn:disabled { opacity: 0.5; cursor: not-allowed; }
#${PANEL_ID} .lcu-log {
  margin-top: 12px; padding: 9px 11px; border-radius: 7px;
  background: rgba(0, 0, 0, 0.42); border: 1px solid rgba(255, 255, 255, 0.08);
  font-size: 12.5px; line-height: 1.6; color: #dcd2c0; white-space: pre-wrap; word-break: break-word;
}
#${FALLBACK_BTN_ID} {
  position: fixed; right: 14px; bottom: 72px; z-index: 2147482900;
  padding: 6px 11px; border-radius: 99px; font-size: 12px; cursor: pointer;
  background: #1b1815; color: #f0d290; border: 1px solid rgba(212, 175, 106, 0.45);
  box-shadow: 0 4px 14px rgba(0,0,0,0.45);
}
`;
        doc.head.appendChild(style);
    }

    function setLog(text, isError = false) {
        const doc = getHostDocument();
        const box = doc.getElementById(`${PANEL_ID}-log`);
        if (!box) return;
        box.style.color = isError ? '#ff9b9b' : '#dcd2c0';
        box.textContent = text;
    }

    function isModalOpen() {
        const doc = getHostDocument();
        return Boolean(doc.getElementById(PANEL_ID)?.classList?.contains('is-open'));
    }

    function syncFormToCfg() {
        const doc = getHostDocument();
        const g = id => doc.getElementById(`${PANEL_ID}-${id}`);
        if (!g('src')) return;
        cfg.sourceInput = g('src').value.trim() || DEFAULT_REPO_SLUG;
        cfg.branch = g('branch').value.trim() || 'main';
        cfg.subDir = g('subdir').value.trim();
        cfg.unifyFixedName = Boolean(g('unify').checked);
        cfg.preserveToggles = Boolean(g('preserve').checked);
        cfg.autoBindGlobal = Boolean(g('autobind').checked);
        cfg.checkOnStartup = Boolean(g('startup').checked);
        if (g('autoscript')) cfg.autoUpdateScript = Boolean(g('autoscript').checked);
        saveCfg();
    }

    function setButtonsDisabled(disabled) {
        const doc = getHostDocument();
        const modal = doc.getElementById(PANEL_ID);
        if (!modal) return;
        modal.querySelectorAll('button.lcu-btn').forEach(b => { b.disabled = disabled; });
    }

    async function refreshPanelStatus() {
        const doc = getHostDocument();
        const statEl = doc.getElementById(`${PANEL_ID}-stat`);
        const cleanBtn = doc.getElementById(`${PANEL_ID}-btn-clean`);
        if (!statEl) return;

        try {
            const st = await inspectLocalState();
            const root = getRootWindow();
            const loaderInfo = root[LOADER_NAME];
            const verLabel = st.localVersion ? `v${escHtml(st.localVersion)}` : '未安装';
            const bookLabel = st.primaryRefBook ? escHtml(st.primaryRefBook) : '暂未导入';
            const bindList = [];
            if (st.activeGlobalMatches.length) bindList.push(`全局已启用 (${st.activeGlobalMatches.map(escHtml).join('、')})`);
            if (st.activeCharMatches.length) bindList.push(`角色卡已绑定 (${st.activeCharMatches.map(escHtml).join('、')})`);
            const bindHtml = bindList.length
                ? bindList.join(' ｜ ')
                : `<span style="color:#f2b880">尚未在全局或角色卡勾选启用</span>` +
                  (st.primaryRefBook ? ` &nbsp;<button type="button" class="lcu-mini-btn" data-act="bind-global">⚡ 点此一键全局启用</button>` : '');
            const dimBtn = st.primaryRefBook
                ? `<button type="button" class="lcu-mini-btn" data-act="toggle-dim">地图: ${st.uid2Enabled ? '2D开' : '1D'} ⇄</button>`
                : '-';
            const multiBtn = st.primaryRefBook && st.hasMultiActEntry
                ? ` <button type="button" class="lcu-mini-btn" data-act="toggle-multi">多动: ${st.multiActEnabled ? '开' : '关'} ⇄</button>`
                : '';
            const ecchiBtn = st.primaryRefBook && st.hasEcchiEntry
                ? ` <button type="button" class="lcu-mini-btn" data-act="toggle-ecchi">性斗: ${st.ecchiEnabled ? '开' : '关'} ⇄</button>`
                : '';
            const maleBtn = st.primaryRefBook && st.hasMaleSbEntry
                ? ` <button type="button" class="lcu-mini-btn" data-act="toggle-male">男状态栏: ${st.maleSbEnabled ? '开' : '关'} ⇄</button>`
                : '';
            const bootMode = loaderInfo?.activeSource || '内置离线基底';

            statEl.innerHTML =
                `<div>当前本地书名：<b>${bookLabel}</b> &nbsp;<span class="lcu-badge">${verLabel}</span></div>` +
                `<div>更新脚本版本：<b>v${escHtml(SCRIPT_VERSION)}</b>（${escHtml(bootMode)} · 支持打开酒馆自动热更）</div>` +
                `<div>启用绑定状态：${bindHtml}</div>` +
                `<div>快捷功能开关：${dimBtn}${multiBtn}${ecchiBtn}${maleBtn}${cfg.lastSyncAt ? ` ｜ 同步：${escHtml(cfg.lastSyncAt)}` : ''}</div>`;

            if (cleanBtn) {
                if (st.oldExtraBooks.length > 0 && st.matchedBooks.includes(FIXED_BOOK_NAME)) {
                    cleanBtn.style.display = 'inline-block';
                    cleanBtn.textContent = `🧹 清理 ${st.oldExtraBooks.length} 本旧版副本`;
                } else {
                    cleanBtn.style.display = 'none';
                }
            }
        } catch (err) {
            statEl.textContent = `读取本地世界书状态失败：${err?.message || String(err)}`;
        }
    }

    async function handleCheckRemote(silent = false) {
        if (isBusy) return;
        if (!silent && isModalOpen()) syncFormToCfg();
        isBusy = true;
        if (!silent) {
            setButtonsDisabled(true);
            setLog('正在连接云端检查世界书与脚本最新版本...');
        }
        try {
            const st = await inspectLocalState();
            const manifestUrls = buildCloudUrls(DEFAULT_MANIFEST_FILE);
            let remoteVer = '';
            let remoteScriptVer = '';
            let changelog = '';
            let lineUsed = '';
            let costMs = 0;

            if (manifestUrls.length > 0) {
                try {
                    const res = await fetchJsonWithFailover(manifestUrls, 6500);
                    remoteVer = String(res.data?.version || '').replace(/^v/i, '');
                    remoteScriptVer = String(res.data?.scriptVersion || '').replace(/^v/i, '');
                    changelog = String(res.data?.changelog || '');
                    lineUsed = res.lineLabel;
                    costMs = res.ms;
                } catch (_) {}
            }

            if (!remoteVer) {
                const bookUrls = buildCloudUrls(DEFAULT_CLOUD_FILE);
                const res = await fetchJsonWithFailover(bookUrls, 9500);
                validateCombatWorldbook(res.data);
                remoteVer = extractVersionFromRawStBook(res.data) || '未知';
                lineUsed = res.lineLabel;
                costMs = res.ms;
            }

            cfg.lastKnownRemoteVer = remoteVer;
            saveCfg();

            const cmp = st.localVersion && remoteVer !== '未知'
                ? compareVersions(remoteVer, st.localVersion)
                : 1;

            if (silent) {
                if (!st.localVersion || cmp > 0) {
                    notify('info', `发现战斗世界书云端新版本 v${remoteVer}（本地 ${st.localVersion ? 'v' + st.localVersion : '未安装'}），点一下「⚡ 一键更新战斗书」即可升级！`);
                }
            } else {
                const statusLine = !st.localVersion
                    ? `世界书云端最新：v${remoteVer}（本地尚未安装）`
                    : cmp > 0
                        ? `🎉 发现世界书新版本！本地 v${st.localVersion} → 云端 v${remoteVer}`
                        : cmp === 0
                            ? `✅ 世界书已是最新 (v${remoteVer})`
                            : `本地世界书 (v${st.localVersion}) 高于云端 (v${remoteVer})`;
                const scriptLine = remoteScriptVer
                    ? `\n脚本本体版本：当前 v${SCRIPT_VERSION} ／ 云端 v${remoteScriptVer}`
                    : '';
                setLog(
                    `${statusLine}${scriptLine}\n线路：${lineUsed} (${costMs}ms)` +
                    (changelog ? `\n更新说明：${changelog}` : '')
                );
            }
        } catch (err) {
            if (!silent) setLog(err?.message || String(err), true);
        } finally {
            isBusy = false;
            if (!silent) setButtonsDisabled(false);
        }
    }

    async function handleManualScriptHotUpdate() {
        if (isBusy) return;
        syncFormToCfg();
        const root = getRootWindow();
        const loader = root[LOADER_NAME];
        if (!loader || typeof loader.checkAndHotSwap !== 'function') {
            setLog('当前不是通过永久自更新壳加载，无法在线热替换脚本本体。', true);
            return;
        }
        isBusy = true;
        setButtonsDisabled(true);
        setLog('正在从云端检查并校验最新脚本本体 (SHA-256 防篡改核对)...');
        try {
            const res = await loader.checkAndHotSwap({ forceCheck: true, keepModalOpen: isModalOpen() });
            if (unloaded) return; // 已被新版脚本无缝接管替换！
            setLog(res.message || `✅ 当前脚本本体已是最新版 (v${SCRIPT_VERSION})。`);
            if (res.updated) {
                notify('success', res.message);
            } else {
                notify('info', res.message || `脚本已是最新 v${SCRIPT_VERSION}`);
            }
        } catch (err) {
            if (!unloaded) {
                setLog(`❌ 脚本热更新失败：${err?.message || String(err)}`, true);
            }
        } finally {
            if (!unloaded) {
                isBusy = false;
                setButtonsDisabled(false);
            }
        }
    }

    async function handleCloudUpdate(fromToolbarQuickClick = false) {
        if (isBusy) {
            notify('info', '正在同步云端世界书中，请稍候...');
            return;
        }
        if (isModalOpen()) syncFormToCfg();
        isBusy = true;
        setButtonsDisabled(true);
        if (fromToolbarQuickClick && !isModalOpen()) {
            notify('info', `正在从 ${cfg.sourceInput || DEFAULT_REPO_SLUG} 拉取最新战斗世界书...`);
        }
        setLog('正在从云端拉取最新战斗世界书 JSON（4 线路自动容灾切换）...');
        let manifestData = null;
        try {
            let targetFile = DEFAULT_CLOUD_FILE;
            const manifestUrls = buildCloudUrls(DEFAULT_MANIFEST_FILE);
            if (manifestUrls.length > 0) {
                try {
                    const mRes = await fetchJsonWithFailover(manifestUrls, 5500);
                    manifestData = mRes.data;
                    if (mRes.data?.file && typeof mRes.data.file === 'string') {
                        targetFile = mRes.data.file.trim();
                    }
                } catch (_) {}
            }

            const bookUrls = buildCloudUrls(targetFile);
            const dl = await fetchJsonWithFailover(bookUrls, 10000);
            setLog(`下载成功（${dl.lineLabel}，${dl.ms}ms），正在无损热写入并迁移绑定...`);

            const res = await applyWorldbookUpdate(dl.data, targetFile);
            if (isModalOpen()) await refreshPanelStatus();

            const msg =
                `✅ 云端热更新完成！\n` +
                `· 目标世界书：${res.targetBookName}\n` +
                `· 版本变更：${res.oldVer === '未安装' ? '首次安装' : 'v' + res.oldVer} → v${res.newVer}（已核验 ${res.verifiedCount} 条）\n` +
                `· 写入通道：${res.writeEngine}（${dl.lineLabel}）\n` +
                `· 个人开关：${res.toggleSummary}` +
                (res.bindNotes.length ? `\n· 绑定迁移：${res.bindNotes.join('；')}` : '');
            setLog(msg);

            const verTip = res.oldVer === res.newVer
                ? `已重新同步最新 v${res.newVer}（共 ${res.verifiedCount} 条，${dl.lineLabel}）`
                : `${res.oldVer === '未安装' ? '首次安装' : 'v' + res.oldVer} → v${res.newVer}（共 ${res.verifiedCount} 条）`;
            notify('success', `✅ ${verTip}`);
        } catch (err) {
            const errMsg = err?.message || String(err);
            setLog(`❌ 更新失败：${errMsg}`, true);
            notify('error', errMsg);
            if (fromToolbarQuickClick && !isModalOpen()) {
                await openPanel();
                setLog(`❌ 一键更新未连上云端：\n${errMsg}\n\n你可点上方「📂 选本地 JSON 热覆盖」离线升级。`, true);
            }
        } finally {
            isBusy = false;
            setButtonsDisabled(false);
        }

        // 若顺带发现云端脚本本体也有新版，自动在后台静默把脚本本体也升到最新
        if (cfg.autoUpdateScript && manifestData?.scriptVersion) {
            const root = getRootWindow();
            const loader = root[LOADER_NAME];
            if (loader && typeof loader.checkAndHotSwap === 'function') {
                const cmpS = compareVersions(manifestData.scriptVersion, SCRIPT_VERSION);
                const shaChanged = manifestData.scriptSha256 && loader.activeSha256 && manifestData.scriptSha256 !== loader.activeSha256;
                if (cmpS > 0 || (cmpS === 0 && shaChanged)) {
                    setTimeout(() => {
                        if (!unloaded) loader.checkAndHotSwap({ preFetchedManifest: manifestData, keepModalOpen: isModalOpen() }).catch(() => {});
                    }, 150);
                }
            }
        }
    }

    function handleLocalFilePick() {
        if (isBusy) return;
        syncFormToCfg();
        const doc = getHostDocument();
        const fileInput = doc.getElementById(`${PANEL_ID}-file`);
        if (fileInput) {
            fileInput.value = '';
            fileInput.click();
        }
    }

    async function onLocalFileSelected(ev) {
        const file = ev?.target?.files?.[0];
        if (!file || isBusy) return;
        isBusy = true;
        setButtonsDisabled(true);
        setLog(`正在读取本地文件「${file.name}」并校验...`);
        try {
            const text = await file.text();
            const parsed = JSON.parse(text);
            const res = await applyWorldbookUpdate(parsed, file.name);
            await refreshPanelStatus();
            const msg =
                `✅ 本地热覆盖完成！\n` +
                `· 来源文件：${file.name}\n` +
                `· 目标世界书：${res.targetBookName}（v${res.newVer}，已核验 ${res.verifiedCount} 条）\n` +
                `· 个人开关：${res.toggleSummary}` +
                (res.bindNotes.length ? `\n· 绑定迁移：${res.bindNotes.join('；')}` : '');
            setLog(msg);
            notify('success', `已从本地文件热更新至 v${res.newVer}`);
        } catch (err) {
            const errMsg = err?.message || String(err);
            setLog(`❌ 本地导入失败：${errMsg}`, true);
            notify('error', errMsg);
        } finally {
            isBusy = false;
            setButtonsDisabled(false);
        }
    }

    function mountModal(autoOpen = false) {
        ensureStyles();
        const doc = getHostDocument();
        let modal = doc.getElementById(PANEL_ID);
        if (modal) modal.remove();

        modal = doc.createElement('div');
        modal.id = PANEL_ID;
        modal.dataset.instanceId = INSTANCE_ID;
        if (autoOpen) modal.classList.add('is-open');
        modal.innerHTML = `
<div class="lcu-card" role="dialog" aria-modal="true">
  <div class="lcu-hd">
    <div class="lcu-title">⚙️ 诡秘战斗世界书 · 云端双自更中心 (脚本 v${escHtml(SCRIPT_VERSION)})</div>
    <button type="button" class="lcu-close" id="${PANEL_ID}-close" title="关闭">&times;</button>
  </div>
  <div class="lcu-stat" id="${PANEL_ID}-stat">正在读取本地世界书状态...</div>

  <div class="lcu-field">
    <label class="lcu-label">云端仓库（已内置绑定 <b>${escHtml(DEFAULT_REPO_SLUG)}</b>，世界书与脚本本体均从此仓库自动同步）</label>
    <input type="text" id="${PANEL_ID}-src" placeholder="${escHtml(DEFAULT_REPO_SLUG)}" value="${escHtml(cfg.sourceInput)}" />
  </div>
  <div class="lcu-row">
    <div class="lcu-field" style="flex:1">
      <label class="lcu-label">Git 分支（默认 main）</label>
      <input type="text" id="${PANEL_ID}-branch" placeholder="main" value="${escHtml(cfg.branch)}" />
    </div>
    <div class="lcu-field" style="flex:1.4">
      <label class="lcu-label">仓库内子目录（根目录留空即可）</label>
      <input type="text" id="${PANEL_ID}-subdir" placeholder="留空表示仓库根目录" value="${escHtml(cfg.subDir)}" />
    </div>
  </div>

  <div class="lcu-checks">
    <label><input type="checkbox" id="${PANEL_ID}-unify" ${cfg.unifyFixedName ? 'checked' : ''} /> 统一收口为固定书名（免攒旧书）</label>
    <label><input type="checkbox" id="${PANEL_ID}-preserve" ${cfg.preserveToggles ? 'checked' : ''} /> 保留我的开关（如 2D/1D 地图开关）</label>
    <label><input type="checkbox" id="${PANEL_ID}-autobind" ${cfg.autoBindGlobal ? 'checked' : ''} /> 自动接棒/启用全局世界书勾选</label>
    <label><input type="checkbox" id="${PANEL_ID}-autoscript" ${cfg.autoUpdateScript ? 'checked' : ''} /> 打开酒馆时自动静默热更新脚本本体</label>
    <label><input type="checkbox" id="${PANEL_ID}-startup" ${cfg.checkOnStartup ? 'checked' : ''} /> 打开酒馆时检查世界书新版提醒</label>
  </div>

  <div class="lcu-actions">
    <button type="button" class="lcu-btn primary" id="${PANEL_ID}-btn-update">⚡ 立即更新世界书</button>
    <button type="button" class="lcu-btn" id="${PANEL_ID}-btn-script">🔄 热更脚本本体</button>
    <button type="button" class="lcu-btn" id="${PANEL_ID}-btn-check">🔍 检查云端版本</button>
    <button type="button" class="lcu-btn" id="${PANEL_ID}-btn-local">📂 选本地 JSON 覆盖</button>
    <button type="button" class="lcu-btn" id="${PANEL_ID}-btn-clean" style="display:none">🧹 清理旧版副本</button>
    <input type="file" id="${PANEL_ID}-file" accept=".json,application/json" style="display:none" />
  </div>

  <div class="lcu-log" id="${PANEL_ID}-log">提示：本脚本已支持「脚本本体 + 战斗世界书」双自动更新！平时无需开此窗口，点工具栏「⚡ 一键更新战斗书」即可一键完成。</div>
</div>`;

        doc.body.appendChild(modal);

        modal.addEventListener('click', (e) => {
            if (e.target === modal && !isBusy) closePanel();
        });
        doc.getElementById(`${PANEL_ID}-close`).addEventListener('click', () => {
            if (!isBusy) closePanel();
        });
        doc.getElementById(`${PANEL_ID}-stat`)?.addEventListener('click', async (e) => {
            const act = e?.target?.dataset?.act;
            if (!act || isBusy) return;
            if (act === 'toggle-dim') {
                await toggleFeatureSwitch('dim');
            } else if (act === 'toggle-multi') {
                await toggleFeatureSwitch('multi');
            } else if (act === 'toggle-ecchi') {
                await toggleFeatureSwitch('ecchi');
            } else if (act === 'toggle-male') {
                await toggleFeatureSwitch('male');
            } else if (act === 'bind-global') {
                const st = await inspectLocalState();
                if (st.primaryRefBook) {
                    const ok = await enableBookGlobally(st.primaryRefBook, Boolean(cfg.unifyFixedName));
                    if (ok) {
                        notify('success', `已在全局世界书中启用「${st.primaryRefBook}」！`);
                        await refreshPanelStatus();
                    } else {
                        notify('warning', '自动启用未生效，请在酒馆顶部世界书面板手动勾选启用。');
                    }
                }
            }
        });
        doc.getElementById(`${PANEL_ID}-btn-update`).addEventListener('click', () => handleCloudUpdate(false));
        doc.getElementById(`${PANEL_ID}-btn-script`).addEventListener('click', handleManualScriptHotUpdate);
        doc.getElementById(`${PANEL_ID}-btn-check`).addEventListener('click', () => handleCheckRemote(false));
        doc.getElementById(`${PANEL_ID}-btn-local`).addEventListener('click', handleLocalFilePick);
        doc.getElementById(`${PANEL_ID}-btn-clean`).addEventListener('click', cleanupOldVersionBooks);
        doc.getElementById(`${PANEL_ID}-file`).addEventListener('change', onLocalFileSelected);
        for (const id of ['src', 'branch', 'subdir', 'unify', 'preserve', 'autobind', 'autoscript', 'startup']) {
            doc.getElementById(`${PANEL_ID}-${id}`)?.addEventListener('change', syncFormToCfg);
        }
    }

    async function openPanel() {
        const doc = getHostDocument();
        if (!doc.getElementById(PANEL_ID)) mountModal(true);
        else doc.getElementById(PANEL_ID).classList.add('is-open');
        await refreshPanelStatus();
    }

    function closePanel() {
        syncFormToCfg();
        const doc = getHostDocument();
        const modal = doc.getElementById(PANEL_ID);
        if (modal) modal.classList.remove('is-open');
    }

    function normalizeStop(ret) {
        if (typeof ret === 'function') return ret;
        if (ret && typeof ret.stop === 'function') return () => ret.stop();
        return null;
    }

    function registerLauncher() {
        const desiredButtons = [
            { name: QUICK_UPDATE_BTN, visible: true },
            { name: SETTINGS_BTN, visible: true },
        ];
        const th = getTH();
        try {
            if (th.getButtonEvent && th.eventOn) {
                if (th.replaceScriptButtons) {
                    th.replaceScriptButtons(desiredButtons);
                } else if (th.appendInexistentScriptButtons) {
                    th.appendInexistentScriptButtons(desiredButtons);
                }
                const s1 = normalizeStop(th.eventOn(th.getButtonEvent(QUICK_UPDATE_BTN), () => handleCloudUpdate(true)));
                const s2 = normalizeStop(th.eventOn(th.getButtonEvent(SETTINGS_BTN), openPanel));
                if (s1) uiStops.push(s1);
                if (s2) uiStops.push(s2);
                return 'script-button';
            }
        } catch (err) {
            console.warn(`[${SCRIPT_NAME}] 注册双马尾按钮失败，切换悬浮按钮兜底:`, err);
        }
        const doc = getHostDocument();
        let fab = doc.getElementById(FALLBACK_BTN_ID);
        if (fab) fab.remove();
        fab = doc.createElement('button');
        fab.id = FALLBACK_BTN_ID;
        fab.dataset.instanceId = INSTANCE_ID;
        fab.type = 'button';
        fab.textContent = QUICK_UPDATE_BTN;
        fab.title = '左键一键云端更新，右键打开设置面板';
        fab.addEventListener('click', () => handleCloudUpdate(true));
        fab.addEventListener('contextmenu', (e) => { e.preventDefault(); openPanel(); });
        doc.body.appendChild(fab);
        return 'floating-button';
    }

    function unload() {
        if (unloaded) return;
        unloaded = true;
        while (uiStops.length) {
            try { uiStops.pop()(); } catch (_) {}
        }
        while (lifecycleStops.length) {
            try { lifecycleStops.pop()(); } catch (_) {}
        }
        const doc = getHostDocument();
        for (const id of [PANEL_ID, STYLE_ID, FALLBACK_BTN_ID]) {
            const el = doc?.getElementById?.(id);
            if (el && (!el.dataset.instanceId || el.dataset.instanceId === INSTANCE_ID)) {
                el.remove();
            }
        }
        const root = getRootWindow();
        if (root[API_NAME]?.instanceId === INSTANCE_ID) {
            try { delete root[API_NAME]; } catch (_) { root[API_NAME] = undefined; }
        }
    }

    function init() {
        if (initialized || unloaded) return;
        initialized = true;
        const root = getRootWindow();

        // 若替换旧实例时旧面板正处于打开状态，热切换后自动保持打开并刷新版本号显示
        const wasOpen = Boolean(getHostDocument()?.getElementById?.(PANEL_ID)?.classList?.contains('is-open'));

        const prev = root[API_NAME];
        if (prev && prev.instanceId !== INSTANCE_ID && typeof prev.unload === 'function') {
            try { prev.unload(); } catch (_) {}
        }

        loadCfg();
        mountModal(wasOpen);
        const mode = registerLauncher();
        if (wasOpen) {
            refreshPanelStatus().then(() => {
                setLog(`✨ 脚本本体已热切换至最新 v${SCRIPT_VERSION}！`);
            });
        }

        const onUnload = () => unload();
        window.addEventListener('pagehide', onUnload);
        window.addEventListener('beforeunload', onUnload);
        lifecycleStops.push(() => {
            window.removeEventListener('pagehide', onUnload);
            window.removeEventListener('beforeunload', onUnload);
        });

        root[API_NAME] = {
            instanceId: INSTANCE_ID,
            scriptVersion: SCRIPT_VERSION,
            openPanel,
            closePanel,
            checkRemote: () => handleCheckRemote(false),
            cloudUpdate: () => handleCloudUpdate(false),
            quickUpdate: () => handleCloudUpdate(true),
            hotUpdateScript: handleManualScriptHotUpdate,
            unload,
            mode,
        };

        if (cfg.checkOnStartup && cfg.sourceInput) {
            setTimeout(() => {
                if (!unloaded) handleCheckRemote(true);
            }, 2500);
        }
    }

    init();
})();
