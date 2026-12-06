import { Injectable, Logger, OnModuleDestroy } from "@nestjs/common";
import {
  connect,
  type ChannelModel,
  type ConfirmChannel,
} from "amqplib";
import type { Prisma } from "@prisma/client";

const OUTBOX_QUEUE = "schools-hubs.domain-events";
const PUBLISH_TIMEOUT_MS = 30_000;

export type OutboxMessage = {
  id: string;
  schoolId: string;
  aggregateType: string;
  aggregateId: string;
  eventType: string;
  payload: Prisma.JsonValue;
  createdAt: Date;
};

@Injectable()
export class OutboxPublisher implements OnModuleDestroy {
  private readonly logger = new Logger(OutboxPublisher.name);
  private readonly url = process.env.OUTBOX_RABBITMQ_URL;
  private connection: ChannelModel | undefined;
  private channel: ConfirmChannel | undefined;
  private connectionTask: Promise<void> | undefined;

  get isEnabled(): boolean {
    return Boolean(this.url);
  }

  async ensureConnected(): Promise<void> {
    if (this.channel) return;
    if (!this.url) {
      throw new Error("OUTBOX_RABBITMQ_URL is required to publish outbox events.");
    }
    if (!this.connectionTask) {
      this.connectionTask = this.openConnection().finally(() => {
        this.connectionTask = undefined;
      });
    }
    await this.connectionTask;
  }

  async publish(event: OutboxMessage): Promise<void> {
    await this.ensureConnected();
    const channel = this.channel;
    if (!channel) {
      throw new Error("RabbitMQ connection closed before publishing an outbox event.");
    }
    const content = Buffer.from(
      JSON.stringify({
        id: event.id,
        schoolId: event.schoolId,
        aggregateType: event.aggregateType,
        aggregateId: event.aggregateId,
        eventType: event.eventType,
        payload: event.payload,
        createdAt: event.createdAt.toISOString(),
      }),
    );
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(
        () => reject(new Error("RabbitMQ publisher confirmation timed out.")),
        PUBLISH_TIMEOUT_MS,
      );
      channel.sendToQueue(
        OUTBOX_QUEUE,
        content,
        {
          persistent: true,
          contentType: "application/json",
          messageId: event.id,
          type: event.eventType,
        },
        (error) => {
          clearTimeout(timeout);
          if (error) {
            reject(error);
          } else {
            resolve();
          }
        },
      );
    });
  }

  async onModuleDestroy(): Promise<void> {
    const channel = this.channel;
    const connection = this.connection;
    this.channel = undefined;
    this.connection = undefined;
    try {
      if (channel) await channel.close();
    } finally {
      if (connection) await connection.close();
    }
  }

  private async openConnection(): Promise<void> {
    const url = this.url;
    if (!url) {
      throw new Error("OUTBOX_RABBITMQ_URL is required to publish outbox events.");
    }
    const connectionUrl = new URL(url);
    connectionUrl.searchParams.set("heartbeat", "30");
    const connection = await connect(connectionUrl.toString(), {
      timeout: 5_000,
    });
    connection.on("error", (error) => {
      this.logger.error(`RabbitMQ connection error: ${error.message}`);
    });
    connection.on("close", () => {
      if (this.connection === connection) {
        this.connection = undefined;
        this.channel = undefined;
      }
    });
    const channel = await connection.createConfirmChannel();
    channel.on("error", (error) => {
      this.logger.error(`RabbitMQ channel error: ${error.message}`);
    });
    channel.on("close", () => {
      if (this.channel === channel) {
        this.channel = undefined;
      }
    });
    await channel.assertQueue(OUTBOX_QUEUE, { durable: true });
    this.connection = connection;
    this.channel = channel;
  }
}
