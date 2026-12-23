import type { ExternalKind } from "./model";

const STORES: Record<string, string> = {
  pg: "PostgreSQL", postgres: "PostgreSQL", psycopg: "PostgreSQL", psycopg2: "PostgreSQL", asyncpg: "PostgreSQL",
  mysql: "MySQL", mysql2: "MySQL", pymysql: "MySQL", MySQLdb: "MySQL",
  sqlite3: "SQLite", "better-sqlite3": "SQLite", aiosqlite: "SQLite",
  mongodb: "MongoDB", mongoose: "MongoDB", pymongo: "MongoDB", motor: "MongoDB",
  redis: "Redis", ioredis: "Redis",
  "@prisma/client": "Database (Prisma)", typeorm: "Database (TypeORM)", sequelize: "Database (Sequelize)", knex: "Database (Knex)",
  "drizzle-orm": "Database (Drizzle)", sqlalchemy: "Database (SQLAlchemy)", sqlmodel: "Database (SQLModel)", peewee: "Database (Peewee)",
  elasticsearch: "Elasticsearch", "@elastic/elasticsearch": "Elasticsearch", "@aws-sdk/client-s3": "Amazon S3", "@aws-sdk/client-dynamodb": "Amazon DynamoDB",
};
const SERVICES: Record<string, string> = {
  stripe: "Stripe", twilio: "Twilio", "@sendgrid/mail": "SendGrid", sendgrid: "SendGrid", nodemailer: "Email server", smtplib: "Email server",
  openai: "OpenAI", "@anthropic-ai/sdk": "Anthropic", anthropic: "Anthropic", boto3: "AWS", "@slack/web-api": "Slack", slack_sdk: "Slack",
  "@octokit/rest": "GitHub", kafkajs: "Kafka", kafka: "Kafka", amqplib: "RabbitMQ", pika: "RabbitMQ",
};
const FILE_PACKAGES = /^(?:node:)?fs(?:\/promises)?$|^fs-extra$/;

export function externalPackage(specifier: string): { kind: ExternalKind; name: string } | undefined {
  if (FILE_PACKAGES.test(specifier)) return { kind: "store", name: "Files" };
  const module = specifier.split(" import ")[0]!;
  const isPython = specifier.includes(" import ") || !/[/@-]/.test(module);
  const root = module.startsWith("@") ? module.split("/").slice(0, 2).join("/") : module.split("/")[0]!;
  const name = isPython ? root.split(".")[0]! : root;
  if (Object.hasOwn(STORES, name)) return { kind: "store", name: STORES[name]! };
  return Object.hasOwn(SERVICES, name) ? { kind: "service", name: SERVICES[name]! } : undefined;
}

export function fileDirection(names: (string | undefined)[]): "in" | "out" | undefined {
  if (names.some((n) => n && /^(?:read|createReadStream)/.test(n))) return "in";
  return names.some((n) => n && /^(?:write|append|createWriteStream|outputFile)/.test(n)) ? "out" : undefined;
}
