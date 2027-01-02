// lunar-javascript（农历/干支/生肖/宜忌/节日/节气/八字）最小类型面：官方无 TS 声明。
// 与 apps/server/src/sql-js.d.ts 同口径——只声明 CalendarPopover 实际用到的 API，
// 完整语义见 node_modules/lunar-javascript。避免整包 any（TS7016）与 vue-tsc 失败。
declare module 'lunar-javascript' {
  interface EightChar {
    getDay(): string;
  }
  interface Lunar {
    getYearInChinese(): string;
    getMonthInChinese(): string;
    getDayInChinese(): string;
    getYearInGanZhi(): string;
    getDayInGanZhi(): string;
    getYearShengXiao(): string;
    getJieQi(): string;
    getFestivals(): string[];
    getDayYi(): string[];
    getDayJi(): string[];
    getEightChar(): EightChar;
  }
  interface Solar {
    getLunar(): Lunar;
    getFestivals(): string[];
    getYear(): number;
    getMonth(): number;
    getDay(): number;
  }
  export const Solar: {
    fromYmd(year: number, month: number, day: number): Solar;
  };
}

// simple-mind-map 插件子路径无随包类型声明；桌面端 tsconfig 不扫 packages/ui/src/*.d.ts，
// 与 packages/ui/src/simple-mind-map-shims.d.ts 同口径补 shim，消除 MindEditor 4 条 TS7016。
declare module 'simple-mind-map/src/plugins/*.js' {
  const plugin: unknown;
  export default plugin;
}
