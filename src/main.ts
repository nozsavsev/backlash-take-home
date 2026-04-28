import { Logger, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';

const bootstrapLogger = new Logger('Bootstrap');

async function bootstrap(): Promise<void> {
  bootstrapLogger.verbose('Creating Nest application');
  try {
    const app = await NestFactory.create(AppModule, {
      logger: ['verbose', 'debug', 'log', 'warn', 'error', 'fatal'],
    });
    app.useGlobalPipes(
      new ValidationPipe({
        transform: true,
        whitelist: true,
        forbidNonWhitelisted: true,
      }),
    );
    const port = Number(process.env.PORT) || 3005;
    bootstrapLogger.debug(`Resolved PORT=${port}`);
    await app.listen(port);
    bootstrapLogger.log(`Listening on http://localhost:${port}`);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    const stack = err instanceof Error ? err.stack : undefined;
    bootstrapLogger.error(`Application failed to start: ${message}`, stack);
    throw err;
  }
}
void bootstrap();
