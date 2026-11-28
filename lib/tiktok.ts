type Product = {
  name: string;
  beans: number;
  imageUrl: string;
};

export async function createTikTokOrder(
  accessToken: string,
  orderId: string,
  product: Product
) {
  const response = await fetch(
    "https://open.tiktokapis.com/v2/minis/trade_order/create/",
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        token_type: "BEANS",
        token_amount: product.beans,
        order_info: {
          order_id: orderId,
          product_name: product.name,
          order_url: `/orders/${orderId}`,
          quantity: 1,
          quantity_unit: "item",
          image_url: product.imageUrl
        }
      })
    }
  );

  const result = await response.json();

  if (
    !response.ok ||
    result.error?.code !== "ok" ||
    !result.data?.trade_order_id
  ) {
    throw new Error("TikTok order creation failed");
  }

  return {
    orderId,
    tradeOrderId: result.data.trade_order_id
  };
}
