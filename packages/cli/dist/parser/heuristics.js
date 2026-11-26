"use strict";
/**
 * DB / API / framework hints. Package imports are the primary signal (precise);
 * source patterns only add what imports can't show (routes, raw SQL, widgets).
 * `text` must be comment-stripped so commented-out code never matches.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.detectDbAccess = detectDbAccess;
exports.detectApiUsage = detectApiUsage;
exports.detectDartFlutterContext = detectDartFlutterContext;
/** Import specifier (or its package root) → label */
const DB_IMPORTS = [
    [/^@prisma\/client$|^prisma$/, 'prisma'],
    [/^mongoose$/, 'mongoose'],
    [/^mongodb$|^pymongo$|^motor$|go\.mongodb\.org\/mongo-driver/, 'mongodb'],
    [/^sequelize$/, 'sequelize'],
    [/^typeorm$/, 'typeorm'],
    [/^drizzle-orm/, 'drizzle'],
    [/^knex$/, 'knex'],
    [/^kysely$/, 'kysely'],
    [/^pg$|^postgres$|^@neondatabase\/serverless$|^psycopg2?$|^asyncpg$|github\.com\/jackc\/pgx|github\.com\/lib\/pq/, 'postgres'],
    [/^mysql2?$|^pymysql$|^mysqlclient$|github\.com\/go-sql-driver\/mysql/, 'mysql'],
    [/^better-sqlite3$|^sqlite3?$|^sqflite|github\.com\/mattn\/go-sqlite3/, 'sqlite'],
    [/^redis$|^ioredis$|^@upstash\/redis$|github\.com\/redis\/go-redis|github\.com\/go-redis/, 'redis'],
    [/^@supabase\/supabase-js$|^supabase$|^supabase_flutter$/, 'supabase'],
    [/^firebase\/firestore$|^firebase-admin|^@google-cloud\/firestore$|^cloud_firestore$|^firebase_database$/, 'firebase_firestore'],
    [/^@aws-sdk\/client-dynamodb$|^@aws-sdk\/lib-dynamodb$/, 'dynamodb'],
    [/^sqlalchemy|^sqlmodel$/, 'sqlalchemy'],
    [/^django\.db/, 'django_orm'],
    [/^peewee$|^tortoise$/, 'python_orm'],
    [/^database\/sql$/, 'database/sql'],
    [/^gorm\.io\/gorm$/, 'gorm'],
    [/^shared_preferences$/, 'shared_preferences'],
    [/^hive|^isar|^drift$|^moor$|^objectbox$/, 'local_db_package'],
    [/^flutter_secure_storage$/, 'secure_storage'],
];
const API_IMPORTS = [
    [/^express$/, 'express'],
    [/^fastify$/, 'fastify'],
    [/^koa$|^@koa\/router$/, 'koa'],
    [/^hono$/, 'hono'],
    [/^@nestjs\/common$/, 'nestjs'],
    [/^@trpc\/server/, 'trpc'],
    [/^graphql$|^@apollo\/server$|^graphql-yoga$|^strawberry$|^graphene$/, 'graphql'],
    [/^fastapi$/, 'fastapi'],
    [/^flask$/, 'flask'],
    [/^django\b/, 'django'],
    [/^aiohttp\.web$/, 'aiohttp'],
    [/^github\.com\/gin-gonic\/gin$/, 'go:gin'],
    [/^github\.com\/labstack\/echo/, 'go:echo'],
    [/^github\.com\/gofiber\/fiber/, 'go:fiber'],
    [/^github\.com\/go-chi\/chi/, 'go:chi'],
    [/^github\.com\/gorilla\/mux$/, 'go:gorilla'],
    [/^google\.golang\.org\/grpc$|^@grpc\/grpc-js$|^grpc$/, 'grpc'],
    [/^axios$/, 'http_client:axios'],
    [/^requests$|^httpx$/, 'http_client:python'],
    [/^openai$/, 'llm:openai'],
    [/^@anthropic-ai\/sdk$|^anthropic$/, 'llm:anthropic'],
    [/^stripe$/, 'stripe'],
    [/^socket\.io$|^socket\.io-client$|^ws$/, 'websocket'],
];
function fromImports(imports, table) {
    const out = new Set();
    for (const spec of imports) {
        const s = spec.replace(/^package:/, '').replace(/^node:/, '');
        for (const [re, label] of table) {
            if (re.test(s) || re.test(s.split('/')[0]))
                out.add(label);
        }
    }
    return out;
}
const RAW_SQL = /\b(?:SELECT\s+(?:DISTINCT\s+)?[\w*.,"`() ]{1,300}?\s+FROM\s+[\w"`.]+|INSERT\s+INTO\s+[\w"`.]+|UPDATE\s+[\w"`.]+\s+SET\s|DELETE\s+FROM\s+[\w"`.]+|CREATE\s+(?:TABLE|INDEX|VIEW)\s)/;
function detectDbAccess(text, lang, imports = []) {
    const found = fromImports(imports, DB_IMPORTS);
    // SQL keywords are matched case-sensitively and structurally so prose like
    // "select a file" or method names like `update()` don't count.
    if (RAW_SQL.test(text))
        found.add('raw_sql');
    if (/\bprisma\.\w+\.(findMany|findUnique|findFirst|create|update|delete|upsert)\(/.test(text)) {
        found.add('prisma');
    }
    if (lang === 'Dart') {
        if (/\bFirebaseFirestore\.instance\b|\bFirebaseDatabase\.instance\b/.test(text))
            found.add('firebase_firestore');
        if (/\bSharedPreferences\.getInstance\(/.test(text))
            found.add('shared_preferences');
        if (/\bopenDatabase\s*\(/.test(text) && imports.some((i) => i.includes('sqflite')))
            found.add('sqlite');
    }
    return [...found].sort();
}
function detectApiUsage(text, lang, imports = [], filePath = '') {
    const found = fromImports(imports, API_IMPORTS);
    if (lang === 'TypeScript' || lang === 'JavaScript') {
        if (/(^|\/)app\/(.+\/)?route\.(t|j)sx?$/.test(filePath) &&
            /\bexport\s+(?:async\s+)?(?:function|const)\s+(GET|POST|PUT|DELETE|PATCH|HEAD|OPTIONS)\b/.test(text)) {
            found.add('next_route');
        }
        if (/(^|\/)pages\/api\//.test(filePath))
            found.add('next_api');
        if (imports.some((i) => i === 'next/server' || i.startsWith('next/navigation')))
            found.add('nextjs');
        if (imports.includes('react') || imports.includes('react-dom') || imports.some((i) => i.startsWith('react/'))) {
            found.add('react');
        }
        if (found.has('express') && /\b(app|router)\.(get|post|put|delete|patch)\s*\(\s*['"`]/.test(text)) {
            found.add('express:routes');
        }
        if (/\bfetch\s*\(\s*[`'"]https?:/.test(text))
            found.add('http_client:fetch');
    }
    else if (lang === 'Python') {
        if (/@\w+\.(get|post|put|delete|patch|route)\s*\(\s*['"]/.test(text))
            found.add('http_routes');
    }
    else if (lang === 'Go') {
        if (/\bhttp\.(HandleFunc|Handle|ListenAndServe)\s*\(/.test(text))
            found.add('go_http');
    }
    else if (lang === 'Dart') {
        for (const label of detectDartFlutterContext(text, imports))
            found.add(label);
    }
    return [...found].sort();
}
/** Flutter/Dart framework signals merged into FileContext.apiUsage for Dart files. */
function detectDartFlutterContext(text, imports = []) {
    const labels = new Set();
    const has = (pkg) => imports.some((i) => i.startsWith(`package:${pkg}/`));
    if (/\bextends\s+StatelessWidget\b/.test(text))
        labels.add('flutter:StatelessWidget');
    if (/\bextends\s+StatefulWidget\b/.test(text))
        labels.add('flutter:StatefulWidget');
    if (/\bextends\s+(ConsumerWidget|ConsumerStatefulWidget|HookConsumerWidget)\b/.test(text)) {
        labels.add('riverpod:ConsumerWidget');
    }
    if (has('provider') || /\b(ChangeNotifierProvider|MultiProvider|ProxyProvider)\b/.test(text)) {
        labels.add('flutter:provider');
    }
    if (has('flutter_riverpod') || has('hooks_riverpod') || has('riverpod'))
        labels.add('riverpod:package');
    if (/\bref\.(watch|read)\s*\(/.test(text))
        labels.add('riverpod:ref');
    if (has('flutter_bloc') || has('bloc') || /\bextends\s+(Bloc|Cubit)</.test(text))
        labels.add('flutter:bloc');
    if (has('get') || /\bGet\.(to|put|find|off)\b|\bObx\s*\(/.test(text))
        labels.add('flutter:getx');
    if (has('go_router') || /\bGoRouter\s*\(/.test(text))
        labels.add('flutter:GoRouter');
    if (/\bNavigator\.(push|pushNamed|pop|pushReplacement)\w*\s*\(|\bMaterialPageRoute\b/.test(text)) {
        labels.add('flutter:Navigator');
    }
    if (has('http') && /\bhttp\.(get|post|put|delete|patch)\s*\(/.test(text))
        labels.add('dart:http');
    if (has('dio') || /\bDio\s*\(/.test(text))
        labels.add('dart:dio');
    if (/\bfactory\s+\w+\.fromJson\s*\(/.test(text) && /\btoJson\s*\(/.test(text))
        labels.add('dart:json_model');
    return [...labels];
}
//# sourceMappingURL=heuristics.js.map