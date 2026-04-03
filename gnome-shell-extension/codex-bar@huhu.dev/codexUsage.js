import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Soup from 'gi://Soup?version=3.0';

Gio._promisify(Gio.File.prototype, 'load_contents_async');
Gio._promisify(Soup.Session.prototype, 'send_and_read_async', 'send_and_read_finish');

const DEFAULT_BASE_URL = 'https://chatgpt.com/backend-api';
const USAGE_PATH = '/wham/usage';
const DECODER = new TextDecoder('utf-8');

function codexHomeDir() {
    const envValue = GLib.getenv('CODEX_HOME')?.trim();
    if (envValue)
        return envValue;

    return GLib.build_filenamev([GLib.get_home_dir(), '.codex']);
}

function getAuthPath() {
    return GLib.build_filenamev([codexHomeDir(), 'auth.json']);
}

function getConfigPath() {
    return GLib.build_filenamev([codexHomeDir(), 'config.toml']);
}

async function loadTextFile(path, {required = true} = {}) {
    const file = Gio.File.new_for_path(path);
    try {
        const [bytes] = await file.load_contents_async(null);
        return DECODER.decode(bytes);
    } catch (error) {
        if (!required && error.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_FOUND))
            return null;

        if (!required && `${error}`.includes('No such file'))
            return null;

        if (required && `${error}`.includes('No such file'))
            throw new Error(`File not found: ${path}`);

        throw error;
    }
}

async function loadJsonFile(path) {
    const text = await loadTextFile(path);

    try {
        return JSON.parse(text);
    } catch (error) {
        throw new Error(`Invalid JSON in ${path}: ${error.message}`);
    }
}

function loadCredentials(data) {
    const apiKey = data.OPENAI_API_KEY;
    if (typeof apiKey === 'string' && apiKey.trim().length > 0) {
        return {accessToken: apiKey.trim(), accountId: null};
    }

    const tokens = data.tokens;
    if (!tokens || typeof tokens !== 'object')
        throw new Error('Codex auth.json exists but contains no tokens.');

    const accessToken = tokens.access_token;
    if (typeof accessToken !== 'string' || accessToken.trim().length === 0)
        throw new Error('Missing access_token in Codex credentials.');

    const accountId = typeof tokens.account_id === 'string' && tokens.account_id.trim().length > 0
        ? tokens.account_id.trim()
        : null;

    return {accessToken: accessToken.trim(), accountId};
}

function parseChatgptBaseUrl(configText) {
    for (const rawLine of configText.split('\n')) {
        const line = rawLine.split('#', 1)[0].trim();
        if (!line || !line.includes('='))
            continue;

        const [rawKey, ...valueParts] = line.split('=');
        if (rawKey.trim() !== 'chatgpt_base_url')
            continue;

        let value = valueParts.join('=').trim();
        if (value.length >= 2 && value[0] === value[value.length - 1] && ['"', '\''].includes(value[0]))
            value = value.slice(1, -1);

        value = value.trim();
        if (value.length > 0)
            return value;
    }

    return null;
}

function normalizeBaseUrl(url) {
    const trimmed = url.trim().replace(/\/+$/, '');
    if (trimmed.length === 0)
        return DEFAULT_BASE_URL;

    if ((trimmed.startsWith('https://chatgpt.com') || trimmed.startsWith('https://chat.openai.com')) &&
        !trimmed.includes('/backend-api')) {
        return `${trimmed}/backend-api`;
    }

    return trimmed;
}

function isAllowedBaseUrl(url) {
    return url.startsWith('https://') ||
        url.startsWith('http://127.0.0.1') ||
        url.startsWith('http://localhost');
}

async function resolveBaseUrl() {
    const configText = await loadTextFile(getConfigPath(), {required: false});
    if (!configText)
        return DEFAULT_BASE_URL;

    const configuredBaseUrl = parseChatgptBaseUrl(configText);
    if (!configuredBaseUrl)
        return DEFAULT_BASE_URL;

    const normalized = normalizeBaseUrl(configuredBaseUrl);
    if (!isAllowedBaseUrl(normalized))
        throw new Error(`Insecure base URL rejected: ${normalized}`);

    return normalized;
}

function parseUsedPercent(value) {
    if (typeof value !== 'number' || Number.isNaN(value))
        return 0;

    return Math.max(0, Math.min(value, 100));
}

function epochToIso(timestamp) {
    if (typeof timestamp !== 'number' || Number.isNaN(timestamp))
        return null;

    return new Date(timestamp * 1000).toISOString();
}

function parseWindow(window) {
    if (!window || typeof window !== 'object')
        return {used_percent: 0};

    const usedPercent = parseUsedPercent(window.used_percent ?? window.usage_percent);
    const limitWindowSeconds = window.limit_window_seconds;
    const windowMinutes = typeof limitWindowSeconds === 'number'
        ? Math.floor(limitWindowSeconds / 60)
        : null;

    return {
        used_percent: usedPercent,
        window_minutes: windowMinutes,
        resets_at: epochToIso(window.reset_at),
    };
}

function extractRateLimits(payload) {
    if (payload.usage && typeof payload.usage === 'object' && payload.usage.primary && typeof payload.usage.primary === 'object') {
        return [
            payload.usage.primary,
            payload.usage.secondary && typeof payload.usage.secondary === 'object' ? payload.usage.secondary : null,
        ];
    }

    if (payload.rate_limit && typeof payload.rate_limit === 'object') {
        return [
            parseWindow(payload.rate_limit.primary_window),
            payload.rate_limit.secondary_window ? parseWindow(payload.rate_limit.secondary_window) : null,
        ];
    }

    if (Array.isArray(payload.rate_limits) && payload.rate_limits.length > 0) {
        return [
            parseWindow(payload.rate_limits[0]),
            payload.rate_limits[1] ? parseWindow(payload.rate_limits[1]) : null,
        ];
    }

    return [
        {used_percent: parseUsedPercent(payload.used_percent ?? payload.usage_percent)},
        null,
    ];
}

function formatWindowLabel(windowMinutes, fallback) {
    if (!Number.isInteger(windowMinutes) || windowMinutes <= 0)
        return fallback;

    if (windowMinutes === 300)
        return '5h limit';
    if (windowMinutes === 10080)
        return 'weekly limit';
    if (windowMinutes % 1440 === 0)
        return `${windowMinutes / 1440}d limit`;
    if (windowMinutes % 60 === 0)
        return `${windowMinutes / 60}h limit`;

    return `${windowMinutes}m limit`;
}

function formatResetText(resetsAt) {
    if (typeof resetsAt !== 'string' || resetsAt.length === 0)
        return 'resets unknown';

    const resetDate = new Date(resetsAt);
    if (Number.isNaN(resetDate.getTime()))
        return 'resets unknown';

    const now = new Date();
    const timeText = new Intl.DateTimeFormat(undefined, {
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
    }).format(resetDate);

    if (resetDate.toDateString() === now.toDateString())
        return `resets ${timeText}`;

    if (resetDate.getFullYear() === now.getFullYear()) {
        const monthDay = new Intl.DateTimeFormat(undefined, {
            day: 'numeric',
            month: 'short',
        }).format(resetDate);
        return `resets ${timeText} on ${monthDay}`;
    }

    const fullDate = new Intl.DateTimeFormat(undefined, {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
    }).format(resetDate);
    return `resets ${timeText} on ${fullDate}`;
}

function formatResetsIn(resetsAt) {
    if (typeof resetsAt !== 'string' || resetsAt.length === 0)
        return 'resets unknown';

    const resetDate = new Date(resetsAt);
    if (Number.isNaN(resetDate.getTime()))
        return 'resets unknown';

    const now = new Date();
    const diffMs = resetDate.getTime() - now.getTime();

    if (diffMs <= 0)
        return 'resets soon';

    const totalMinutes = Math.floor(diffMs / 60000);
    const totalHours = Math.floor(totalMinutes / 60);
    const days = Math.floor(totalHours / 24);
    const hours = totalHours % 24;
    const minutes = totalMinutes % 60;

    if (days > 0)
        return `Resets in ${days}d ${hours}h`;

    if (hours > 0)
        return `Resets in ${hours}h ${minutes}m`;

    return `Resets in ${minutes}m`;
}

function formatUpdatedAgo(fetchedAt) {
    if (!fetchedAt)
        return 'Updated --';

    const fetchDate = new Date(fetchedAt);
    if (Number.isNaN(fetchDate.getTime()))
        return 'Updated --';

    const now = new Date();
    const diffMs = now.getTime() - fetchDate.getTime();

    if (diffMs < 60000)
        return 'Updated just now';

    const minutes = Math.floor(diffMs / 60000);
    if (minutes < 60)
        return `Updated ${minutes}m ago`;

    const hours = Math.floor(minutes / 60);
    if (hours < 24)
        return `Updated ${hours}h ago`;

    const days = Math.floor(hours / 24);
    return `Updated ${days}d ago`;
}

function formatPlanType(planType) {
    if (typeof planType !== 'string' || planType.length === 0)
        return null;

    const displayNames = {
        guest: 'Guest',
        free: 'Free',
        go: 'Go',
        plus: 'Plus',
        pro: 'Pro',
        free_workspace: 'Free Workspace',
        team: 'Team',
        business: 'Business',
        education: 'Education',
        quorum: 'Quorum',
        k12: 'K12',
        enterprise: 'Enterprise',
        edu: 'Edu',
    };

    return displayNames[planType] ?? planType;
}

function parseCredits(credits) {
    if (!credits || typeof credits !== 'object')
        return null;

    const hasCredits = credits.has_credits === true;
    const unlimited = credits.unlimited === true;

    let balance = null;
    if (typeof credits.balance === 'number') {
        balance = credits.balance;
    } else if (typeof credits.balance === 'string') {
        const parsed = parseFloat(credits.balance);
        if (!Number.isNaN(parsed))
            balance = parsed;
    }

    return {has_credits: hasCredits, unlimited, balance};
}

function buildRows(payload) {
    const [primary, secondary] = extractRateLimits(payload);
    const rows = [{
        label: formatWindowLabel(primary.window_minutes, '5h limit'),
        used_percent: parseUsedPercent(primary.used_percent),
        left_percent: 100 - parseUsedPercent(primary.used_percent),
        resets_at: primary.resets_at ?? null,
        resets_text: formatResetText(primary.resets_at),
    }];

    if (secondary) {
        rows.push({
            label: formatWindowLabel(secondary.window_minutes, 'weekly limit'),
            used_percent: parseUsedPercent(secondary.used_percent),
            left_percent: 100 - parseUsedPercent(secondary.used_percent),
            resets_at: secondary.resets_at ?? null,
            resets_text: formatResetText(secondary.resets_at),
        });
    }

    return rows.slice(0, 2);
}

async function fetchUsagePayload(baseUrl, credentials) {
    const session = new Soup.Session();
    const message = new Soup.Message({
        method: 'GET',
        uri: GLib.Uri.parse(`${baseUrl}${USAGE_PATH}`, GLib.UriFlags.NONE),
    });
    message.request_headers.append('Accept', 'application/json');
    message.request_headers.append('Authorization', `Bearer ${credentials.accessToken}`);
    if (credentials.accountId)
        message.request_headers.append('ChatGPT-Account-Id', credentials.accountId);

    const bytes = await session.send_and_read_async(message, GLib.PRIORITY_DEFAULT, null);
    const body = DECODER.decode(bytes.toArray());
    const status = message.get_status();

    if (status === 401 || status === 403)
        throw new Error('Authentication failed with 401/403. Re-run `codex` to log in again.');

    if (status < 200 || status >= 300)
        throw new Error(`Codex API returned HTTP ${status}${body ? `: ${body}` : ''}`);

    let payload;
    try {
        payload = JSON.parse(body);
    } catch (error) {
        throw new Error(`Failed to parse API response as JSON: ${error.message}`);
    }

    if (!payload || typeof payload !== 'object' || Array.isArray(payload))
        throw new Error('Expected a JSON object from /wham/usage.');

    return payload;
}

export {formatResetsIn, formatUpdatedAgo};

export async function loadUsageStatus() {
    const authPath = getAuthPath();
    const authData = await loadJsonFile(authPath);
    const credentials = loadCredentials(authData);
    const baseUrl = await resolveBaseUrl();
    const payload = await fetchUsagePayload(baseUrl, credentials);
    const rows = buildRows(payload);

    return {
        status: 'ok',
        source: `${baseUrl}${USAGE_PATH}`,
        fetched_at: new Date().toISOString(),
        primary: rows[0] ?? null,
        secondary: rows[1] ?? null,
        plan_type: formatPlanType(payload.plan_type),
        credits: parseCredits(payload.credits),
    };
}
