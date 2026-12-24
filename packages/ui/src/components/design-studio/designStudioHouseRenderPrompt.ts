import type { PlanSpatialNarrative } from './designStudioPlanNarrative';

export interface HouseRenderPromptInput {
  floors: number;
  widthMm: number;
  depthMm: number;
  floorLabel: string;
  floorAreaM2: number;
  roomInventory: string[];
  spatialNarrative: PlanSpatialNarrative | null;
  inputLabel: string;
}

function formatMeters(mm: number): string {
  return (Math.round(mm / 10) / 100).toFixed(2).replace(/\.?0+$/, '');
}

/**
 * 完整房屋图（平面效果图 → 地面视角建筑外观）的专用提示词。
 * 楼层、占地、面积和房间清单必须在最前面作为硬约束，且不能叠用面向照片的预设
 * （预设里的“严格保持原构图 / 玻璃栏杆立柱”会把俯视平面带成多层公寓楼）。
 */
export function buildHouseRenderPrompt(input: HouseRenderPromptInput): string {
  const floors = Math.max(1, Math.round(Number(input.floors) || 1));
  const singleStory = floors === 1;
  const widthM = formatMeters(input.widthMm);
  const depthM = formatMeters(input.depthMm);
  const footprintArea = Math.round(((input.widthMm * input.depthMm) / 1e6) * 10) / 10;
  const netArea = Math.round((Number(input.floorAreaM2) || 0) * 10) / 10;
  const rooms = input.roomInventory.filter(Boolean);
  const narrative = input.spatialNarrative;
  const floorRule = singleStory
    ? '这是单层住宅（只有 1F），整栋建筑只能有 1 层：只允许一圈外墙、一个屋顶、一排门窗和一道檐口；严禁出现 2 层及以上、重复叠层、阁楼层、公寓楼、住宅楼、塔楼、裙楼、多个楼栋、多排窗户、多排阳台、层间线脚或玻璃幕墙高楼。'
    : `整栋建筑必须正好 ${floors} 层，不得多画或少画；各楼层窗墙关系与阳台位置可按真实住宅功能有克制变化。`;
  const heightRule = singleStory
    ? '单层住宅的檐口高度约 3.3–4.5 m，体量必须是一栋一层小住宅，不能拔高成多层住宅或公寓楼。'
    : `总高度按 ${floors} 层住宅的比例，层数与窗排数量必须与 ${floors} 层一致。`;
  const roomText = narrative?.roomText || '保持输入平面图中的房间数量、面积与相对方位。';
  const entrance = narrative?.entranceLine || '';

  return [
    '任务：根据输入参考图中的同一套住宅方案，生成地面视角的写实建筑外观效果图（不是俯视图、不是户型图）。',
    `【最高优先级：楼层】当前方案共 ${floors} 层。${floorRule}`,
    `【占地与面积】以输入平面图外轮廓为准：建筑面宽约 ${widthM} m、进深约 ${depthM} m，建筑占地约 ${footprintArea}㎡（占地外轮廓面积，不是公寓总建筑面积）。${netArea > 0 ? `当前楼层室内净面积合计约 ${netArea}㎡。` : ''}共 ${rooms.length} 个室内空间：${rooms.join('、') || '无'}。`,
    `【房间格局】${roomText}${entrance} 以上格局必须保留：不得增加、减少、合并房间，不得改成走廊式公寓或酒店布局；外立面开窗位置必须与这些房间、门窗和入口方位对应。`,
    `【输入参考图】当前楼层：${input.floorLabel}；输入参考图：${input.inputLabel}。它用于读取当前方案的外轮廓、朝向和设计风格；若参考图与上述楼层、占地、房间清单冲突，以上述设计数据为准。输入参考图是俯视平面，输出不得保留俯视视角、平面构图、色块、图框或图纸标注。`,
    `【镜头与体量】${heightRule}从主入口所在立面的半正面低机位看整栋建筑，相机水平、竖向线条保持垂直、轻微透视、24mm 移轴镜头、低畸变、建筑居中完整入画。`,
    '【材质与风格】现代简约自建房：暖白墙面、原木/木纹饰面、大面积玻璃、真实屋面材质、入口台阶、克制庭院绿化；真实阳光、自然阴影、照片级超写实建筑摄影、8K 质感。',
    `【禁止】禁止${singleStory ? '多层住宅、' : ''}公寓楼、住宅小区楼栋、酒店/办公楼立面、重复窗排、重复阳台、玻璃幕墙塔楼、鸟瞰图、俯视平面图、户型图、文字标注、水印。`,
    `【最终自检】成图前核对：楼层=${floors}；占地≈${widthM}×${depthM} m（${footprintArea}㎡）；室内空间数=${rooms.length}${singleStory ? '；画面中只能看到 1 层外墙和 1 个屋顶' : ''}。`,
  ].join('');
}
