import winston from 'winston';

const { combine, timestamp, colorize, printf, json } = winston.format;

const consoleFormat = printf(({ level, message, timestamp: ts, ...meta }) => {
  const extra = Object.keys(meta).length ? ` ${JSON.stringify(meta)}` : '';
  return `${ts} [${level}] ${message}${extra}`;
});

export const logger = winston.createLogger({
  level: process.env.VERBOSE === 'true' ? 'debug' : 'info',
  transports: [
    new winston.transports.Console({
      format: combine(
        colorize(),
        timestamp({ format: 'HH:mm:ss' }),
        consoleFormat,
      ),
    }),
    new winston.transports.File({
      filename: 'pipeline.log',
      format: combine(timestamp(), json()),
    }),
  ],
});
