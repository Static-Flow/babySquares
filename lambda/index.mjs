import { randomUUID, timingSafeEqual } from 'node:crypto';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  QueryCommand,
  PutCommand,
  DeleteCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';

import { GAMES, GAME_KEYS, isValidSquare, computeResults } from './scoring.mjs';

const TABLE = process.env.TABLE_NAME;
const LOCK_AT = process.env.LOCK_AT;
const ADMIN_KEY = process.env.ADMIN_KEY || '';
const VENMO_HANDLE = process.env.VENMO_HANDLE || 'tannerbeau';
const BUY_IN_CENTS = Number(process.env.BUY_IN_CENTS || 500);
const CUT_RATE = Number(process.env.CUT_RATE || 0.1);

const BOARD_PK = 'BOARD';
const CONFIG_PK = 'CONFIG';
const CONFIG_SK = 'STATE';

const MAX_PICKS_PER_OWNER = 60;
const MAX_PICKS_TOTAL = 3000;
const MAX_NAME_LENGTH = 40;

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}), {
  marshallOptions: { removeUndefinedValues: true },
});

const json = (statusCode, body) => ({
  statusCode,
  headers: {
    'content-type': 'application/json',
    'cache-control': 'no-store, max-age=0',
  },
  body: JSON.stringify(body),
});

const fail = (statusCode, error) => json(statusCode, { error });

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const lockAtMs = () => Date.parse(LOCK_AT);
const isLocked = () => Date.now() >= lockAtMs();

function assertUnlocked() {
  if (isLocked()) {
    throw new HttpError(409, 'Guessing closed at midnight Thursday. All picks are final.');
  }
}

function isAdmin(headers) {
  const supplied = headers?.['x-admin-key'];
  if (!supplied || !ADMIN_KEY) return false;
  const a = Buffer.from(String(supplied));
  const b = Buffer.from(ADMIN_KEY);
  return a.length === b.length && timingSafeEqual(a, b);
}

function requireAdmin(headers) {
  if (!isAdmin(headers)) throw new HttpError(401, 'Not authorized.');
}

function requireOwnerToken(headers) {
  const token = String(headers?.['x-owner-token'] || '');
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(token)) {
    throw new HttpError(400, 'Missing or malformed owner token.');
  }
  return token;
}

function parseBody(event) {
  if (!event.body) return {};
  const raw = event.isBase64Encoded
    ? Buffer.from(event.body, 'base64').toString('utf8')
    : event.body;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('not an object');
    }
    return parsed;
  } catch {
    throw new HttpError(400, 'Request body must be a JSON object.');
  }
}

async function loadPicks() {
  const items = [];
  let ExclusiveStartKey;
  do {
    const page = await ddb.send(
      new QueryCommand({
        TableName: TABLE,
        KeyConditionExpression: 'pk = :pk',
        ExpressionAttributeValues: { ':pk': BOARD_PK },
        ExclusiveStartKey,
      }),
    );
    items.push(...(page.Items || []));
    ExclusiveStartKey = page.LastEvaluatedKey;
  } while (ExclusiveStartKey);
  return items;
}

async function loadConfig() {
  const page = await ddb.send(
    new QueryCommand({
      TableName: TABLE,
      KeyConditionExpression: 'pk = :pk AND sk = :sk',
      ExpressionAttributeValues: { ':pk': CONFIG_PK, ':sk': CONFIG_SK },
    }),
  );
  return page.Items?.[0] || {};
}

async function buildState(ownerToken) {
  const [picks, config] = await Promise.all([loadPicks(), loadConfig()]);

  const results = computeResults(picks, config.results || {}, {
    buyInCents: BUY_IN_CENTS,
    cutRate: CUT_RATE,
  });

  const pledgedSquares = picks.filter((p) => p.paidIntent || p.paidConfirmed).length;

  return {
    now: new Date().toISOString(),
    lockAt: LOCK_AT,
    locked: isLocked(),
    buyInCents: BUY_IN_CENTS,
    cutRate: CUT_RATE,
    venmo: { handle: VENMO_HANDLE, url: `https://venmo.com/u/${VENMO_HANDLE}` },
    games: GAME_KEYS.map((k) => ({
      key: k,
      label: GAMES[k].label,
      blurb: GAMES[k].blurb,
      squares: GAMES[k].squares,
      adminLabel: GAMES[k].adminLabel,
      adminStep: GAMES[k].adminStep,
    })),
    picks: picks
      .map((p) => ({
        pickId: p.pickId,
        game: p.game,
        square: p.square,
        name: p.name,
        paidIntent: Boolean(p.paidIntent),
        paidConfirmed: Boolean(p.paidConfirmed),
        createdAt: p.createdAt,
        mine: Boolean(ownerToken) && p.ownerToken === ownerToken,
      }))
      .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt))),
    totals: {
      picks: picks.length,
      paidSquares: results.paidSquares,
      pledgedSquares,
      potCents: results.potCents,
      pledgedPotCents: pledgedSquares * BUY_IN_CENTS,
    },
    published: Boolean(config.publishedAt),
    publishedAt: config.publishedAt || null,
    results,
  };
}

async function createPick(event, headers) {
  assertUnlocked();
  const ownerToken = requireOwnerToken(headers);
  const body = parseBody(event);

  const game = String(body.game || '');
  const square = String(body.square || '');
  const name = String(body.name || '').trim().replace(/\s+/g, ' ');
  const paidIntent = Boolean(body.paidIntent);

  if (!GAME_KEYS.includes(game)) throw new HttpError(400, 'Unknown game.');
  if (!isValidSquare(game, square)) throw new HttpError(400, 'Unknown square.');
  if (name.length < 1) throw new HttpError(400, 'Please enter a name.');
  if (name.length > MAX_NAME_LENGTH) {
    throw new HttpError(400, `Name must be ${MAX_NAME_LENGTH} characters or fewer.`);
  }

  const existing = await loadPicks();
  if (existing.length >= MAX_PICKS_TOTAL) throw new HttpError(429, 'The board is full.');

  const mine = existing.filter((p) => p.ownerToken === ownerToken);
  if (mine.length >= MAX_PICKS_PER_OWNER) {
    throw new HttpError(429, `You have hit the ${MAX_PICKS_PER_OWNER} pick limit.`);
  }
  if (mine.some((p) => p.game === game && p.square === square)) {
    throw new HttpError(409, 'You already claimed that square.');
  }

  const pickId = randomUUID();
  const item = {
    pk: BOARD_PK,
    sk: `PICK#${pickId}`,
    pickId,
    game,
    square,
    name,
    ownerToken,
    paidIntent,
    paidConfirmed: false,
    createdAt: new Date().toISOString(),
  };

  await ddb.send(
    new PutCommand({
      TableName: TABLE,
      Item: item,
      ConditionExpression: 'attribute_not_exists(sk)',
    }),
  );

  return json(201, { pickId, state: await buildState(ownerToken) });
}

async function deletePick(pickId, headers) {
  const admin = isAdmin(headers);
  let ownerToken = null;

  if (!admin) {
    assertUnlocked();
    ownerToken = requireOwnerToken(headers);
  }

  try {
    await ddb.send(
      new DeleteCommand({
        TableName: TABLE,
        Key: { pk: BOARD_PK, sk: `PICK#${pickId}` },
        ConditionExpression: admin
          ? 'attribute_exists(sk)'
          : 'attribute_exists(sk) AND ownerToken = :t',
        ExpressionAttributeValues: admin ? undefined : { ':t': ownerToken },
      }),
    );
  } catch (err) {
    if (err.name === 'ConditionalCheckFailedException') {
      throw new HttpError(403, 'That pick belongs to someone else, or is already gone.');
    }
    throw err;
  }

  return json(200, { deleted: pickId, state: await buildState(ownerToken) });
}

async function setResults(event, headers) {
  requireAdmin(headers);
  const body = parseBody(event);

  const ranges = { time: [0, 23], weight: [1, 20], length: [5, 40] };
  const results = {};
  for (const key of GAME_KEYS) {
    const raw = body[key];
    if (raw === undefined || raw === null || raw === '') continue;
    const value = Number(raw);
    const [lo, hi] = ranges[key];
    if (!Number.isFinite(value) || value < lo || value > hi) {
      throw new HttpError(400, `${key} must be a number between ${lo} and ${hi}.`);
    }
    results[key] = key === 'time' ? Math.floor(value) : value;
  }

  const publishedAt = Object.keys(results).length > 0 ? new Date().toISOString() : null;

  await ddb.send(
    new PutCommand({
      TableName: TABLE,
      Item: { pk: CONFIG_PK, sk: CONFIG_SK, results, publishedAt },
    }),
  );

  return json(200, { state: await buildState(null) });
}

async function verifyPayment(pickId, event, headers) {
  requireAdmin(headers);
  const body = parseBody(event);
  const paidConfirmed = Boolean(body.paidConfirmed);

  try {
    await ddb.send(
      new UpdateCommand({
        TableName: TABLE,
        Key: { pk: BOARD_PK, sk: `PICK#${pickId}` },
        UpdateExpression: 'SET paidConfirmed = :p',
        ConditionExpression: 'attribute_exists(sk)',
        ExpressionAttributeValues: { ':p': paidConfirmed },
      }),
    );
  } catch (err) {
    if (err.name === 'ConditionalCheckFailedException') {
      throw new HttpError(404, 'No such pick.');
    }
    throw err;
  }

  return json(200, { state: await buildState(null) });
}

export const handler = async (event) => {
  const method = event?.requestContext?.http?.method || 'GET';
  const path = (event?.rawPath || '').replace(/\/+$/, '') || '/';
  const headers = event?.headers || {};

  try {
    if (method === 'GET' && path === '/api/state') {
      const token = headers['x-owner-token'];
      return json(200, await buildState(/^[A-Za-z0-9_-]{8,64}$/.test(String(token || '')) ? String(token) : null));
    }

    if (method === 'POST' && path === '/api/picks') {
      return await createPick(event, headers);
    }

    let m = path.match(/^\/api\/picks\/([A-Za-z0-9-]{6,64})$/);
    if (method === 'DELETE' && m) {
      return await deletePick(m[1], headers);
    }

    if (method === 'POST' && path === '/api/admin/results') {
      return await setResults(event, headers);
    }

    m = path.match(/^\/api\/admin\/picks\/([A-Za-z0-9-]{6,64})\/verify$/);
    if (method === 'POST' && m) {
      return await verifyPayment(m[1], event, headers);
    }

    m = path.match(/^\/api\/admin\/picks\/([A-Za-z0-9-]{6,64})$/);
    if (method === 'DELETE' && m) {
      requireAdmin(headers);
      return await deletePick(m[1], headers);
    }

    if (method === 'POST' && path === '/api/admin/check') {
      requireAdmin(headers);
      return json(200, { ok: true });
    }

    return fail(404, 'Not found.');
  } catch (err) {
    if (err instanceof HttpError) return fail(err.status, err.message);
    console.error('unhandled error', err);
    return fail(500, 'Something went wrong. Try again.');
  }
};
