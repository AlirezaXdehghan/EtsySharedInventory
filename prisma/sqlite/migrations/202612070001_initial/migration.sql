-- CreateTable
CREATE TABLE "InventoryState" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "version" INTEGER NOT NULL DEFAULT 0,
    "stockRevision" INTEGER NOT NULL DEFAULT 0,
    "approved" BOOLEAN NOT NULL DEFAULT false,
    "token" TEXT,
    "oauthState" TEXT,
    "oauthVerifier" TEXT,
    "oauthExpires" BIGINT,
    "syncLock" TEXT,
    "syncStarted" BIGINT
);

-- CreateTable
CREATE TABLE "InventoryGroup" (
    "key" TEXT NOT NULL PRIMARY KEY,
    "quantity" INTEGER NOT NULL,
    "label" TEXT NOT NULL,
    "brand" TEXT NOT NULL DEFAULT '',
    "garment" TEXT NOT NULL DEFAULT '',
    "color" TEXT NOT NULL DEFAULT '',
    "size" TEXT NOT NULL DEFAULT ''
);

-- CreateTable
CREATE TABLE "InventoryMember" (
    "key" TEXT NOT NULL PRIMARY KEY,
    "listingId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "pool" TEXT NOT NULL,
    "units" INTEGER NOT NULL,
    "signature" TEXT,
    "sku" TEXT,
    CONSTRAINT "InventoryMember_pool_fkey" FOREIGN KEY ("pool") REFERENCES "InventoryGroup" ("key") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "ProductAlias" (
    "memberKey" TEXT NOT NULL,
    "productId" TEXT NOT NULL,

    PRIMARY KEY ("memberKey", "productId"),
    CONSTRAINT "ProductAlias_memberKey_fkey" FOREIGN KEY ("memberKey") REFERENCES "InventoryMember" ("key") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "PaidOrder" (
    "receiptId" TEXT NOT NULL PRIMARY KEY,
    "eventId" TEXT NOT NULL
);

-- CreateTable
CREATE TABLE "OrderDemand" (
    "receiptId" TEXT NOT NULL,
    "poolKey" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,

    PRIMARY KEY ("receiptId", "poolKey"),
    CONSTRAINT "OrderDemand_receiptId_fkey" FOREIGN KEY ("receiptId") REFERENCES "PaidOrder" ("receiptId") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "WebhookEvent" (
    "eventId" TEXT NOT NULL PRIMARY KEY,
    "receiptId" TEXT NOT NULL,
    "status" TEXT NOT NULL
);

-- CreateTable
CREATE TABLE "ReviewIssue" (
    "key" TEXT NOT NULL PRIMARY KEY,
    "reason" TEXT NOT NULL,
    "eventId" TEXT NOT NULL
);

-- CreateTable
CREATE TABLE "SyncJob" (
    "listingId" TEXT NOT NULL PRIMARY KEY,
    "revision" INTEGER NOT NULL,
    "status" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL,
    "error" TEXT
);

-- CreateIndex
CREATE INDEX "InventoryMember_listingId_idx" ON "InventoryMember"("listingId");

-- CreateIndex
CREATE INDEX "InventoryMember_pool_idx" ON "InventoryMember"("pool");

-- CreateIndex
CREATE INDEX "ProductAlias_productId_idx" ON "ProductAlias"("productId");

-- CreateIndex
CREATE INDEX "WebhookEvent_receiptId_idx" ON "WebhookEvent"("receiptId");

