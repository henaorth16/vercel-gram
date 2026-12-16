-- AlterTable
ALTER TABLE "User" ADD COLUMN "notifyOnPause" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "TrackedProject" ADD COLUMN "lastKnownState" TEXT;

-- CreateTable
CREATE TABLE "UserWebhook" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "publicId" TEXT NOT NULL,
    "teamId" TEXT,
    "vercelWebhookId" TEXT,
    "encryptedSecret" TEXT,
    "secretIv" TEXT,
    "secretTag" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "lastEventAt" DATETIME,
    "lastEventType" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "UserWebhook_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "UserWebhook_publicId_key" ON "UserWebhook"("publicId");

-- CreateIndex
CREATE INDEX "UserWebhook_userId_idx" ON "UserWebhook"("userId");
