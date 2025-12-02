require('dotenv').config();
const express = require("express");
const fetch = require("node-fetch");
const bodyParser = require("body-parser");
const path = require("path");

const TOKEN = process.env.MSK_TOKEN;
const ORG_HREF = process.env.ORG_HREF;
const PORT = process.env.PORT || 3000;

const app = express();
app.use(bodyParser.urlencoded({ extended: true }));
app.use(bodyParser.json());
app.use(express.static("views"));

app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "views/index.html"));
});

app.get("/suppliers", async (req, res) => {
  try {
    const response = await fetch(
      "https://online.moysklad.ru/api/remap/1.2/entity/counterparty?filter=isSupplier=true",
      { headers: { Authorization: `Bearer ${TOKEN}` } }
    );
    const data = await response.json();
    res.json(data.rows.map(s => ({ id: s.id, name: s.name })));
  } catch (err) {
    console.error(err);
    res.status(500).send([]);
  }
});

app.post("/create-order", async (req, res) => {
  const { supplierId, analysisDays, forecastDays, packageSize, reservePercent } = req.body;

  try {
    const productsRes = await fetch(
      `https://online.moysklad.ru/api/remap/1.2/entity/product?filter=supplier.id==${supplierId}`,
      { headers: { Authorization: `Bearer ${TOKEN}` } }
    );
    const productsData = await productsRes.json();
    const orderProducts = [];

    for (const product of productsData.rows) {
      const dateFrom = new Date(Date.now() - analysisDays * 86400000).toISOString();
      const dateTo = new Date().toISOString();

      const salesRes = await fetch(
        `https://online.moysklad.ru/api/remap/1.2/report/sales/byorder?filter=moment>${dateFrom};moment<${dateTo}&product.id=${product.id}`,
        { headers: { Authorization: `Bearer ${TOKEN}` } }
      );
      const salesData = await salesRes.json();
      const totalSold = salesData.rows.reduce((sum, row) => sum + row.quantity, 0);
      const avgDaily = totalSold / analysisDays;

      let forecastQty = avgDaily * forecastDays - (product.stock || 0);
      if ((product.stock || 0) <= 0 && forecastQty > 0) {
        forecastQty *= 1 + reservePercent / 100;
      }

      const pkg = product.packageSize || packageSize;
      const orderQty = Math.ceil(forecastQty / pkg) * pkg;

      if (orderQty > 0) orderProducts.push({ ...product, orderQty });
    }

    if (orderProducts.length > 0) {
      const positions = orderProducts.map(p => ({
        assortment: { meta: { href: p.meta.href, type: "product", mediaType: "application/json" }},
        quantity: p.orderQty,
        price: p.salePrice
      }));

      await fetch("https://online.moysklad.ru/api/remap/1.2/entity/supplierorder", {
        method: "POST",
        headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          supplier: {
            meta: {
              href: `https://online.moysklad.ru/api/remap/1.2/entity/counterparty/${supplierId}`,
              type: "counterparty",
              mediaType: "application/json"
            }
          },
          organization: { meta: { href: ORG_HREF, type: "organization", mediaType: "application/json" }},
          positions
        })
      });

      res.send("✅ Заказ поставщику успешно сформирован!");
    } else {
      res.send("⚠ Нет позиций для заказа.");
    }
  } catch (error) {
    console.error(error);
    res.status(500).send("❌ Ошибка при формировании заказа.");
  }
});

app.listen(PORT, () => console.log(`Сервер запущен на http://localhost:${PORT}`));