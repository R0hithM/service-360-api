-- Persist customer segment ('B2B' | 'B2C') on sales_orders so guest B2B
-- invoices without a customer profile or GSTIN still display the B2B tag.
ALTER TABLE sales_orders
  ADD COLUMN IF NOT EXISTS customer_segment VARCHAR(10);
