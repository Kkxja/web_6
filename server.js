import express from 'express';
import pgPromise from 'pg-promise';
import 'dotenv/config';

import fs from 'node:fs';
import YAML from 'yaml';
import swaggerUi from 'swagger-ui-express';

import { randomInt } from 'node:crypto';

const app = express();
const pgp = pgPromise();

const PORT = Number(process.env.PORT || 4000);
const BASE_URL = (process.env.BASE_URL || `http://localhost:${PORT}`)
    .replace(/\/+$/, '');

const db = pgp({
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT || 5432),
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME
});

app.use(express.json());

const openapi = YAML.parse(
    fs.readFileSync(new URL('../openapi.yaml', import.meta.url), 'utf8')
);

app.use('/docs', swaggerUi.serve, swaggerUi.setup(openapi));

function generateCode() {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
    let code = '';

    for (let i = 0; i < 7; i++) {
        code += chars[randomInt(chars.length)];
    }

    return code;
}

function validateUrl(value) {
    if (typeof value !== 'string') {
        return false;
    }

    try {
        const url = new URL(value);

        return url.protocol === 'http:' || url.protocol === 'https:';
    } catch {
        return false;
    }
}

function formatLink(row) {
    return {
        code: row.code,
        shortUrl: `${BASE_URL}/${row.code}`,
        originalUrl: row.original_url,
        createdAt: row.created_at,
        clicks: row.clicks
    };
}

app.get('/api/health', async (req, res) => {
    try {
        await db.one('SELECT 1');

        res.status(200).json({
            status: 'ok',
            database: 'up'
        });
    } catch {
        res.status(503).json({
            error: {
                code: 'DATABASE_UNAVAILABLE',
                message: 'База даних недоступна'
            }
        });
    }
});