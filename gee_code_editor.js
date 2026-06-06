/**
 * ============================================================
 * 汕头市澄海区义丰溪河口红树林分析
 * Google Earth Engine Code Editor (在线编辑器)
 * ============================================================
 *
 * 使用方法:
 *   1. 打开 https://code.earthengine.google.com/
 *   2. 登录 Google 账号 (需先注册: https://earthengine.google.com/signup/)
 *   3. 把这段代码完整复制粘贴到编辑器中间代码面板
 *   4. 点击顶部的 "Run" 按钮 → 地图自动加载结果
 *
 * 输出内容:
 *   - 真彩色卫星影像
 *   - NDVI / EVI 植被指数图层
 *   - MNDWI 水体指数图层
 *   - 红树林分布图层
 *   - 控制台打印面积统计
 *   - 多年面积变化图表
 */

// ============================================================
// 1. 定义研究区域 —— 义丰溪河口 (澄海区, 汕头市)
// ============================================================

// 矩形边界 [minLon, minLat, maxLon, maxLat]
var studyBounds = ee.Geometry.Rectangle([116.820, 23.430, 116.875, 23.495]);

var center = ee.Geometry.Point([116.847, 23.462]);

// 定位地图到研究区域
Map.centerObject(studyBounds, 12);
Map.addLayer(studyBounds, {color: 'yellow'}, '研究区域边界');

// ============================================================
// 2. 加载 Sentinel-2 卫星影像 (10m 分辨率)
// ============================================================

// 2024 全年影像, 云量 < 30%, 中位数合成去云
var s2_collection = ee.ImageCollection('COPERNICUS/S2_SR_HARMONIZED')
  .filterBounds(studyBounds)
  .filterDate('2024-01-01', '2024-12-31')
  .filter(ee.Filter.lt('CLOUDY_PIXEL_PERCENTAGE', 30));

// 如果 2024 云量太大影像太少, 改用 2023-2024 两年
var imageCount = s2_collection.size();
var collection = ee.ImageCollection(
  ee.Algorithms.If(
    imageCount.lt(3),
    ee.ImageCollection('COPERNICUS/S2_SR_HARMONIZED')
      .filterBounds(studyBounds)
      .filterDate('2023-01-01', '2024-12-31')
      .filter(ee.Filter.lt('CLOUDY_PIXEL_PERCENTAGE', 30)),
    s2_collection
  )
);

var image = collection.median().clip(studyBounds);

print('影像数量:', collection.size());

// 真彩色显示 (B4=Red, B3=Green, B2=Blue)
Map.addLayer(
  image,
  {min: 0, max: 3000, bands: ['B4', 'B3', 'B2']},
  '真彩色影像 (Sentinel-2)'
);

// ============================================================
// 3. 计算指数: NDVI, MNDWI, EVI
// ============================================================

// 3a. NDVI 归一化植被指数
var ndvi = image.normalizedDifference(['B8', 'B4']).rename('NDVI');
Map.addLayer(
  ndvi,
  {min: -0.2, max: 0.9, palette: [
    '#d73027','#fc8d59','#fee08b','#d9ef8b','#91cf60','#1a9850'
  ]},
  'NDVI 植被指数'
);

// 3b. MNDWI 改进归一化水体指数 (区分潮间带水体)
var mndwi = image.normalizedDifference(['B3', 'B11']).rename('MNDWI');
Map.addLayer(
  mndwi,
  {min: -0.5, max: 0.5, palette: [
    '#d73027','#fc8d59','#ffffbf','#91cf60','#4575b4'
  ]},
  'MNDWI 水体指数'
);

// 3c. EVI 增强植被指数 (对浓密植被如红树林更敏感)
var evi = image.expression(
  '2.5 * ((NIR - RED) / (NIR + 6 * RED - 7.5 * BLUE + 1))',
  {
    'NIR': image.select('B8'),
    'RED': image.select('B4'),
    'BLUE': image.select('B2')
  }
).rename('EVI');
Map.addLayer(
  evi,
  {min: 0, max: 1, palette: ['white', 'lightgreen', 'darkgreen']},
  'EVI 增强植被指数'
);

// ============================================================
// 4. 红树林分类提取
// ============================================================
// 红树林特征: 高植被 + 潮间带近水环境
//   NDVI > 0.4  (健康浓密植被)
//   MNDWI 在 -0.2 ~ 0.3 之间 (潮间带/近水, 非完全陆地也非开阔水面)

var mangroveMask = ndvi.gt(0.4)
  .and(mndwi.gt(-0.2))
  .and(mndwi.lt(0.3))
  .selfMask()
  .rename('Mangrove');

// 深绿色显示红树林
Map.addLayer(
  mangroveMask,
  {palette: ['#006400']},
  '红树林分布'
);

// 半透明绿色叠加在真彩色上
Map.addLayer(
  mangroveMask.visualize({min: 1, max: 1, palette: ['#00ff00']})
    .updateMask(mangroveMask),
  {opacity: 0.35},
  '红树林-半透明叠加'
);

// ============================================================
// 5. 红树林斑块矢量化 (便于查看斑块轮廓)
// ============================================================

var mangrovePatches = mangroveMask.reduceToVectors({
  geometry: studyBounds,
  scale: 10,
  geometryType: 'polygon',
  eightConnected: true,
  maxPixels: 1e9
});

// 空心显示斑块边界
Map.addLayer(
  mangrovePatches,
  {color: '#004400', fillColor: '00000000'},
  '红树林斑块边界'
);

// ============================================================
// 6. 计算红树林面积
// ============================================================

var areaPixels = mangroveMask.reduceRegion({
  reducer: ee.Reducer.count(),
  geometry: studyBounds,
  scale: 10,
  maxPixels: 1e9
});

// 安全获取像素数 (可能为 null)
var pixelCount = ee.Number(
  ee.Algorithms.If(
    areaPixels.contains('Mangrove'),
    areaPixels.get('Mangrove'),
    0
  )
);

// Sentinel-2 10m 分辨率: 每像素 100m²
var areaHectares = pixelCount.multiply(100).divide(10000);
var areaKm2 = pixelCount.multiply(100).divide(1000000);

print('========================================');
print('  义丰溪河口红树林面积统计 (2024)');
print('========================================');
print('红树林斑块数量:', mangrovePatches.size());
print('红树林像素数:', pixelCount);
print('面积 (公顷):', areaHectares);
print('面积 (km²):', areaKm2);
print('========================================');

// ============================================================
// 7. 多年变化分析 (Landsat 2019-2024)
// ============================================================

var years = [2019, 2020, 2021, 2022, 2023, 2024];

var yearAreas = years.map(function(year) {
  var landsat = ee.ImageCollection('LANDSAT/LC08/C02/T1_L2')
    .filterBounds(studyBounds)
    .filterDate(
      ee.Number(year).format('%d').cat('-01-01'),
      ee.Number(year).format('%d').cat('-12-31')
    )
    .filter(ee.Filter.lt('CLOUD_COVER', 30));

  var img = landsat.median().clip(studyBounds);

  var ndviL = img.normalizedDifference(['SR_B5', 'SR_B4']);
  var mndwiL = img.normalizedDifference(['SR_B3', 'SR_B6']);

  var mangroveL = ndviL.gt(0.4)
    .and(mndwiL.gt(-0.2))
    .and(mndwiL.lt(0.3))
    .selfMask();

  var stats = mangroveL.reduceRegion({
    reducer: ee.Reducer.count(),
    geometry: studyBounds,
    scale: 30,
    maxPixels: 1e9
  });

  // Landsat 30m: 每像素 900m²
  var areaHa = ee.Number(
    ee.Algorithms.If(
      stats.contains('NDVI'),
      stats.getNumber('NDVI').multiply(900).divide(10000),
      0
    )
  );

  return ee.Feature(null, {
    'year': year,
    'area_hectares': areaHa
  });
});

var yearCollection = ee.FeatureCollection(yearAreas);

print('========================================');
print('  多年红树林面积变化 (Landsat 估算)');
print('========================================');

// 打印表格
yearAreas.forEach(function(f) {
  f = ee.Feature(f);
  print(ee.String('年份: ').cat(f.getNumber('year').format('%d'))
    .cat('  面积: ')
    .cat(f.getNumber('area_hectares').format('%.1f'))
    .cat(' 公顷'));
});

// ============================================================
// 8. 绘制面积变化柱状图
// ============================================================

var chartData = yearCollection.aggregate_array('area_hectares');

var chart = ui.Chart.array.values({
  array: chartData,
  axis: 0,
  xLabels: years
})
.setChartType('ColumnChart')
.setOptions({
  title: '义丰溪河口红树林面积变化 (2019-2024)',
  hAxis: {title: '年份', format: '####'},
  vAxis: {title: '面积 (公顷)'},
  colors: ['#006400'],
  legend: {position: 'none'},
  height: 400
});

print(chart);

// ============================================================
// 9. 导出数据到 Google Drive (可选)
// ============================================================

// 如需导出红树林分布 GeoTIFF, 取消下面注释:
// Export.image.toDrive({
//   image: mangroveMask,
//   description: 'Yifeng_Mangrove_2024',
//   folder: 'GEE_Exports',
//   scale: 10,
//   region: studyBounds,
//   maxPixels: 1e9,
//   fileFormat: 'GeoTIFF'
// });

// 如需导出斑块矢量 Shapefile, 取消下面注释:
// Export.table.toDrive({
//   collection: mangrovePatches,
//   description: 'Yifeng_Mangrove_Patches',
//   folder: 'GEE_Exports',
//   fileFormat: 'SHP'
// });

// ============================================================
// 10. 地图标注
// ============================================================

var legend = ui.Panel({
  style: {
    position: 'bottom-left',
    padding: '8px 15px'
  }
});

legend.add(ui.Label({
  value: '义丰溪河口红树林',
  style: {
    fontWeight: 'bold',
    fontSize: '16px',
    margin: '0 0 4px 0',
    color: '#006400'
  }
}));

legend.add(ui.Label({
  value: '汕头市澄海区 | Sentinel-2 2024',
  style: {fontSize: '11px', color: '#333333'}
}));

Map.add(legend);

// ============================================================
// 完成
// ============================================================

print('');
print('分析完成! 在左侧 Layers 面板切换图层:');
print('  1. 真彩色影像       - 实际卫星地貌');
print('  2. NDVI 植被指数    - 植被健康度 (绿=好, 红=差)');
print('  3. MNDWI 水体指数   - 蓝=水体, 绿=陆地');
print('  4. EVI 增强植被指数 - 浓密植被区域');
print('  5. 红树林分布       - 深绿色区域');
print('  6. 红树林斑块边界   - 斑块轮廓线');
print('');
print('提示: 点击右上角 Inspector 标签,');
print('      然后点击地图上任意位置可查看各图层数值。');
