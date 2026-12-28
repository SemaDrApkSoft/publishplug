// The database independently blocks test receipts unless its operator enables them.
export const testCheckoutEnabled =
  import.meta.env["VITE_PUBLISHPLUG_TEST_CHECKOUT"] === "true" ||
  (import.meta.env.DEV && import.meta.env["VITE_PUBLISHPLUG_PREVIEW"] === "true");
