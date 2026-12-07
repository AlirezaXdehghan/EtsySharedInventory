-- CreateTable
CREATE TABLE "InventoryState" (
    "id" INTEGER NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,
    "stockRevision" INTEGER NOT NULL DEFAULT 0,
    "approved" BOOLEAN NOT NULL DEFAULT false,
    "token" TEXT,
    "oauthState" TEXT,
    "oauthVerifier" TEXT,
    "oauthExpires" BIGINT,
    "syncLock" TEXT,
    "syncStarted" BIGINT,

    CONSTRAINT "InventoryState_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InventoryGroup" (
    "key" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "label" TEXT NOT NULL,
    "brand" TEXT NOT NULL DEFAULT '',
    "garment" TEXT NOT NULL DEFAULT '',
    "color" TEXT NOT NULL DEFAULT '',
    "size" TEXT NOT NULL DEFAULT '',

    CONSTRAINT "InventoryGroup_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "InventoryMember" (
    "key" TEXT NOT NULL,
    "listingId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "pool" TEXT NOT NULL,
    "units" INTEGER NOT NULL,
    "signature" TEXT,
    "sku" TEXT,

    CONSTRAINT "InventoryMember_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "ProductAlias" (
    "memberKey" TEXT NOT NULL,
    "productId" TEXT NOT NULL,

    CONSTRAINT "ProductAlias_pkey" PRIMARY KEY ("memberKey","productId")
);

-- CreateTable
CREATE TABLE "PaidOrder" (
    "receiptId" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,

    CONSTRAINT "PaidOrder_pkey" PRIMARY KEY ("receiptId")
);

-- CreateTable
CREATE TABLE "OrderDemand" (
    "receiptId" TEXT NOT NULL,
    "poolKey" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,

    CONSTRAINT "OrderDemand_pkey" PRIMARY KEY ("receiptId","poolKey")
);

-- CreateTable
CREATE TABLE "WebhookEvent" (
    "eventId" TEXT NOT NULL,
    "receiptId" TEXT NOT NULL,
    "status" TEXT NOT NULL,

    CONSTRAINT "WebhookEvent_pkey" PRIMARY KEY ("eventId")
);

-- CreateTable
CREATE TABLE "ReviewIssue" (
    "key" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,

    CONSTRAINT "ReviewIssue_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "SyncJob" (
    "listingId" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "status" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL,
    "error" TEXT,

    CONSTRAINT "SyncJob_pkey" PRIMARY KEY ("listingId")
);

-- CreateIndex
CREATE INDEX "InventoryMember_listingId_idx" ON "InventoryMember"("listingId");

-- CreateIndex
CREATE INDEX "InventoryMember_pool_idx" ON "InventoryMember"("pool");

-- CreateIndex
CREATE INDEX "ProductAlias_productId_idx" ON "ProductAlias"("productId");

-- CreateIndex
CREATE INDEX "WebhookEvent_receiptId_idx" ON "WebhookEvent"("receiptId");

-- AddForeignKey
ALTER TABLE "InventoryMember" ADD CONSTRAINT "InventoryMember_pool_fkey" FOREIGN KEY ("pool") REFERENCES "InventoryGroup"("key") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductAlias" ADD CONSTRAINT "ProductAlias_memberKey_fkey" FOREIGN KEY ("memberKey") REFERENCES "InventoryMember"("key") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrderDemand" ADD CONSTRAINT "OrderDemand_receiptId_fkey" FOREIGN KEY ("receiptId") REFERENCES "PaidOrder"("receiptId") ON DELETE RESTRICT ON UPDATE CASCADE;

