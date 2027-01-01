# Print Check

Checks STL and 3MF files for problems before 3D printing.

**[Open in the browser](https://osmantugraseker35-lab.github.io/print-check/?lang=en)** · **[Download for Windows](https://github.com/osmantugraseker35-lab/print-check/releases/latest/download/print-check.exe)**

English · [Türkçe](#baski-kontrol)

![Print Check](docs/screenshot-en.webp)

It checks STL and 3MF files before 3D printing, marks the trouble spots on the model and says what to do. The check runs inside the browser and the file is not uploaded anywhere.

The page opens in English; the button at the top switches to Turkish. In Turkish the app is called baski-kontrol.

It also works without internet: download the repository (**Code → Download ZIP**) and double-click `index.html`.

**Still on `baski-kontrol.exe` (1.1.0 or older)?** Download `print-check.exe` once by hand. Those versions cannot update themselves after the rename. Your settings are kept.

## What it looks for

| Check | What it finds |
|---|---|
| Scale | A model exported in metres or inches |
| Bed fit | The printer's build volume, rotating around Z if needed |
| Open surface | Holes in the mesh |
| Non-manifold edge | Edges shared by more than two faces |
| Flipped face | Triangles facing inward |
| Thin wall | Walls narrower than two lines, surfaces thinner than two layers |
| Loose part | Parts that never touch the body |
| Island | Places whose first layer lands on empty space |
| Overhang | Surfaces past the angle limit and the support volume under them |
| Bed contact | A base that is small for the height |

It also searches for the print orientation that needs less support and gives you the rotated STL.

## Command line

Needs Node.js 22 or newer.

```bash
npx github:osmantugraseker35-lab/print-check model.stl
```

The output is in English; `--lang tr` gives it in Turkish. The exit code is 1 if there is an error that must be fixed, so it can be used in CI. `--json` gives the result as JSON, `--orient` searches for a print orientation, and `--help` lists all options.

## How it works

**Columns.** The model is split into 0.2 mm columns perpendicular to the bed ([columns.ts](src/core/columns.ts)). In each column the surface intersections are sorted by height and the winding number is kept: a face looking down enters material, a face looking up leaves it. Where the number is not zero, the column is solid. Overlapping parts become one volume this way, with no separate union step.

So that two triangles sharing an edge do not count the same point twice, the edge test orders the endpoints by vertex index. The rounding error comes out the same in both triangles.

**Islands.** An island can only be born at a layer where a new column interval starts. So not all layers are scanned: only the intervals starting at that layer are grouped with their neighbours and checked for anything touching from the layer below ([support.ts](src/core/checks/support.ts)).

**Thin walls.** A ray is cast inward from the surface and the distance to the opposite face is measured ([walls.ts](src/core/checks/walls.ts)). Ray queries are sped up with a bounding volume hierarchy. The limit changes with the slope of the surface, because the nozzle width decides a vertical wall and the layer height a horizontal one.

**Print orientation.** The largest flat faces of the part are laid on the bed in turn, the support volume is computed for each pose and the smallest is chosen ([orient.ts](src/core/orient.ts)).

The core ([src/core](src/core)) is independent of the screen and uses no 3D library. The web page calls it in a Web Worker, the command line calls it directly.

## Results on real parts

Tried on 245 parts from my own scale models, 1.9 million triangles in total:

| Result | Parts |
|---|---|
| Ready to print | 74 |
| Warnings | 169 |
| Needs fixing | 2 |

The most useful finding came from the bow hull of TCG Anadolu: the tips of eight support triangles under the deck did not touch the hull and started 0.4-1.3 mm in the air. On screen they looked attached.

Checking the largest part, 214 thousand triangles, takes about 2.6 seconds.

## Limits

- Short bridges supported at both ends also count as overhangs. Most printers print them without support.
- Details smaller than the column spacing (0.2 mm, wider on large parts) can be missed.
- The support volume is all the space under the overhang. A slicer will use less material.

## Development

```bash
npm install
npm run dev      # web interface
npm test         # tests
npm run build    # command line and web output
```

The tests use shapes whose result can be computed by hand: box, cone, nested and loose parts.

## License

The code is [MIT](LICENSE) licensed. The sample model `public/altay-kule.stl` comes from the [Altay_3D_Maket](https://github.com/osmantugraseker35-lab/Altay_3D_Maket) repository and is licensed CC BY 4.0.

---

# baski-kontrol

STL ve 3MF dosyalarını 3D baskıdan önce sorunlara karşı kontrol eder.

**[Tarayıcıda aç](https://osmantugraseker35-lab.github.io/print-check/?lang=tr)** · **[Windows için indir](https://github.com/osmantugraseker35-lab/print-check/releases/latest/download/print-check.exe)**

[English](#print-check) · Türkçe

![Print Check, Türkçe arayüz](docs/screenshot-tr.webp)

STL ve 3MF dosyalarını 3D baskıdan önce kontrol eder. Sorunlu yerleri modelin üstünde gösterir, ne yapılacağını yazar.

**Hâlâ `baski-kontrol.exe` (1.1.0 ya da eskisi) kullanıyorsanız** `print-check.exe` dosyasını bir kez elle indirin. O sürümler ad değişikliğinden sonra kendini güncelleyemiyor. Ayarlarınız kalır.

Kontrol tarayıcının içinde yapılır, dosya hiçbir yere yüklenmez.

İnternetsiz de çalışır: depoyu indir (**Code → Download ZIP**), `index.html` dosyasına çift tıkla.

## Neye bakar

| Kontrol | Ne arar |
|---|---|
| Ölçek | Metre ya da inç olarak dışa aktarılmış model |
| Tablaya sığma | Yazıcının baskı alanı, gerekirse Z ekseninde döndürerek |
| Açık yüzey | Ağdaki delikler |
| Çakışan kenar | İkiden fazla yüzün paylaştığı kenarlar |
| Ters yüzey | İçeri bakan üçgenler |
| İnce duvar | İki hattan dar duvar, iki katmandan ince yüzey |
| Kopuk parça | Gövdeye hiç değmeyen parçalar |
| Havada başlayan bölge | İlk katmanı boşluğa denk gelen yerler |
| Çıkıntı | Açı sınırını aşan yüzeyler ve altlarındaki destek hacmi |
| Tabla teması | Yüksekliğine göre küçük kalan taban |

Ayrıca daha az destek isteyen baskı yönünü arar ve döndürülmüş STL'yi verir.

## Komut satırı

Node.js 22 ya da üstü gerekir.

```bash
npx github:osmantugraseker35-lab/print-check model.stl --lang tr
```

```
1_govde_bas  107,5 x 32 x 31,1 mm, 47,8 cm³, 12.322 üçgen
  uyarı  İnce duvar: 51 mm² bölge ince, kalınlığı 0,17 mm'ye kadar düşüyor.
         Tek hat ya da tek katman basılır, kırılgan olur.
  uyarı  Havada başlayan bölge: 8 bölge boşlukta başlıyor, en alçağı 17,1 mm yükseklikte.
         Desteksiz basılırsa ilk katmanı düşer. Destek aç ya da yönünü değiştir.
  uyarı  Çıkıntı: 342 mm² yüzey 45° sınırını aşıyor.
         Altındaki boşluk 2,2 cm³. Destek aç ya da yönünü değiştir.
  Basılır, uyarılara bak
```

Çıktı varsayılan olarak İngilizcedir, `--lang tr` Türkçe yazar. Düzeltilmesi gereken bir hata varsa çıkış kodu 1 olur, bu yüzden CI içinde de kullanılabilir. `--json` ile sonuç JSON olarak alınır, `--yon` baskı yönü arar, bütün seçenekler `--help` ile listelenir.

## Nasıl çalışır

**Sütunlar.** Model, tablaya dik 0,2 mm'lik sütunlara bölünür ([columns.ts](src/core/columns.ts)). Her sütunda yüzey kesişimleri yüksekliğe göre sıralanır ve sarım sayısı tutulur: alta bakan yüz malzemeye giriş, üste bakan yüz çıkıştır. Sayı sıfırdan farklıysa orası doludur. İç içe geçen parçalar böylece ayrıca birleştirme işlemi yapmadan tek hacim olur.

Kenarı paylaşan iki üçgen aynı noktayı iki kez saymasın diye kenar testi, uçları köşe numarasına göre sıralayarak yapılır. Yuvarlama hatası iki üçgende de aynı çıkar.

**Havada başlayan bölgeler.** Bir ada ancak yeni bir sütun aralığının başladığı katmanda doğabilir. Bu yüzden bütün katmanlar taranmaz, yalnızca o katmanda başlayan aralıklar komşularıyla gruplanır ve bir alt katmana değen var mı diye bakılır ([support.ts](src/core/checks/support.ts)).

**İnce duvar.** Yüzeyden içeri ışın atılıp karşı yüze kadar olan mesafe ölçülür ([walls.ts](src/core/checks/walls.ts)). Işın sorguları sınırlayıcı kutu ağacıyla hızlandırılır. Sınır yüzeyin eğimine göre değişir, çünkü dik duvarı nozül genişliği, yatay yüzeyi katman yüksekliği belirler.

**Baskı yönü.** Parçanın en büyük düz yüzeyleri sırayla tablaya yatırılır, her duruşta destek hacmi hesaplanır ve en azı seçilir ([orient.ts](src/core/orient.ts)).

Çekirdek ([src/core](src/core)) ekrandan bağımsızdır. Web sayfası onu bir Web Worker içinde, komut satırı doğrudan çağırır.

## Gerçek parçalarda sonuç

Kendi maketlerimden 245 parçada denendi, toplam 1,9 milyon üçgen:

| Sonuç | Parça |
|---|---|
| Baskıya hazır | 74 |
| Uyarı var | 169 |
| Düzeltilmeli | 2 |

En işe yarayan bulgu TCG Anadolu'nun baş gövdesinden çıktı: güverte altındaki sekiz destek üçgeninin ucu gövdeye değmiyor, 0,4-1,3 mm açıkta başlıyordu. Ekranda bitişik görünüyordu.

214 bin üçgenli en büyük parçanın kontrolü yaklaşık 2,6 saniye sürüyor.

## Sınırları

- İki ucu desteklenen kısa köprüler de çıkıntı sayılır. Çoğu yazıcı bunları desteksiz basar.
- Sütun aralığından (0,2 mm, büyük parçalarda daha geniş) küçük ayrıntılar kaçabilir.
- Destek hacmi, çıkıntının altındaki boşluğun tamamıdır. Dilimleyicinin harcayacağı malzeme bundan azdır.

## Geliştirme

```bash
npm install
npm run dev      # web arayüzü
npm test         # testler
npm run build    # komut satırı ve web çıktısı
```

Testler sonucu elle hesaplanabilen şekillerle yapılır: kutu, koni, iç içe geçmiş ve kopuk parçalar.

## Lisans

Kod [MIT](LICENSE) lisanslıdır. Örnek model `public/altay-kule.stl`, [Altay_3D_Maket](https://github.com/osmantugraseker35-lab/Altay_3D_Maket) deposundan gelir ve CC BY 4.0 ile lisanslıdır.
