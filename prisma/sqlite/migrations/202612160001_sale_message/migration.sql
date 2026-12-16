ALTER TABLE "InventoryState" ADD COLUMN "saleMessage" TEXT;
ALTER TABLE "InventoryState" ADD COLUMN "saleMessageOn" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "InventoryState" ADD COLUMN "saleMessageBefore" TEXT;
