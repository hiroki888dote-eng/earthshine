# Earthshine: Voyage to the Moon

実際の時間で月まで往復する、放置型の月旅行アプリです。

**開く:** https://hiroki888dote-eng.github.io/earthshine/

個人の学習用に作ったもので、NASA・JAXAなどの機関とは関係ありません。

## 使っている素材

- 地形・月と地球の画像・天の川・雲: NASA（PGDA / SVS / GIBS）
- 発射場まわりの写真: Sentinel-2 cloudless 2016 by EOX（Copernicus Sentinelデータを加工、CC BY 4.0）
- 星の一覧: HYG Database（CC BY-SA。`tex/stars.bin` は必要な項目だけを取り出して並べ直した物で、同じCC BY-SAで使えます）
- 天体の計算: Astronomy Engine（MIT）、3D表示: three.js（MIT）

くわしい出典は、アプリの図鑑にも書いてあります。

## 旅の知らせ（通知）

使うと決めた人だけ、月面着陸などの少し前に通知が届きます。通知の宛先と場面の種類・時刻だけを、知らせを送る係（Cloudflare）に預けます。通知をやめるか、最後の知らせを送ると消えます。
