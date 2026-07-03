/* =========================================================
   Annual Leave Calculator · 核心计算逻辑
   -----------------------------------------------------------
   设计说明：
   - 所有计算在浏览器完成，无后端、无存储。
   - 计算逻辑拆分为多个"纯函数"（相同输入必得相同输出），
     便于单元测试与后续维护。
   - 业务规则集中在顶部常量与函数注释中，方便 HR 调整。
   ========================================================= */

/* =========================================================
   业务规则常量（集中配置，规则变化时改这里即可）
   ========================================================= */

// 1 天等于多少小时
const HOURS_PER_DAY = 8;

// 每年分 4 个季度发放，每季度发放全年额度的比例
const QUARTERS_PER_YEAR = 4;

// 季度发放日（月份从 0 开始：0=1月, 3=4月, 6=7月, 9=10月）
// Q1 = 1/1, Q2 = 4/1, Q3 = 7/1, Q4 = 10/1
const QUARTER_START_MONTHS = [0, 3, 6, 9];

// 司龄档位表：按查询日"累计工龄"（自首次参加工作日起算）判定年度应享年假（单位：小时）
// years 表示"满 X 年"的下限，取满足 tenureYears >= years 的最高档
// 注意：档位依据的是首次参加工作以来的累计工龄，而非在本公司的入职时长。
const TENURE_TIERS = [
  { minYears: 20, hours: 120 }, // 满 20 年以上 → 120 小时（15 天）
  { minYears: 10, hours: 80 },  // 满 10 年未满 20 年 → 80 小时（10 天）
  { minYears: 1,  hours: 40 },  // 满 1 年未满 10 年 → 40 小时（5 天）
  { minYears: 0,  hours: 0 },   // 未满 1 年 → 0 小时
];

// 年假有效期：截止到次年的 6 月 30 日（月份 5 = 6月，日 30）
const EXPIRY_MONTH = 5;
const EXPIRY_DAY = 30;

// 折算公式的年度天数基数（业务规定按 365 计算）
const PRORATE_DAY_BASE = 365;

/* =========================================================
   日期工具函数
   ========================================================= */

/**
 * 将 <input type="date"> 的字符串 (YYYY-MM-DD) 解析为本地日期对象。
 * 直接 new Date("YYYY-MM-DD") 会按 UTC 解析，可能产生时区偏差，
 * 故手动拆分构造为本地时间的零点。
 * @param {string} str - 形如 "2025-05-20"
 * @returns {Date|null} 解析失败返回 null
 */
function parseDate(str) {
  if (!str) return null;
  const parts = str.split("-");
  if (parts.length !== 3) return null;
  const year = Number(parts[0]);
  const month = Number(parts[1]);
  const day = Number(parts[2]);
  if (!year || !month || !day) return null;
  return new Date(year, month - 1, day);
}

/**
 * 将日期对象格式化为 "YYYY-MM-DD" 便于显示。
 * @param {Date} date
 * @returns {string}
 */
function formatDate(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * 计算两个日期相差多少个"整天"（b - a），忽略时分秒。
 * @param {Date} a
 * @param {Date} b
 * @returns {number} 天数（可为负）
 */
function daysBetween(a, b) {
  const MS_PER_DAY = 24 * 60 * 60 * 1000;
  const aMid = new Date(a.getFullYear(), a.getMonth(), a.getDate());
  const bMid = new Date(b.getFullYear(), b.getMonth(), b.getDate());
  return Math.round((bMid - aMid) / MS_PER_DAY);
}

/* =========================================================
   核心业务计算函数（纯函数）
   ========================================================= */

/**
 * 计算累计工龄：从首次参加工作日到查询日的完整"年"和"月"。
 * 采用日历法：先算整年，再算不足一年的整月。
 * @param {Date} hireDate - 首次参加工作日期
 * @param {Date} queryDate - 查询日期
 * @returns {{years:number, months:number, totalYears:number}}
 *   years/months 用于展示；totalYears 为带小数的年数，用于档位判定的辅助。
 */
function calcTenure(hireDate, queryDate) {
  let years = queryDate.getFullYear() - hireDate.getFullYear();
  let months = queryDate.getMonth() - hireDate.getMonth();
  let days = queryDate.getDate() - hireDate.getDate();

  // 若当前"日"还没到入职"日"，说明这个月未满，月数减一
  if (days < 0) {
    months -= 1;
  }
  // 若月数为负，向年借位
  if (months < 0) {
    years -= 1;
    months += 12;
  }

  return {
    years: Math.max(0, years),
    months: Math.max(0, months),
    totalYears: years + months / 12,
  };
}

/**
 * 根据"已满整年数"判定年度应享年假档位（小时）。
 * 注意：档位只看满几个整年，而非小数年。
 * @param {number} fullYears - 已满的整年数（calcTenure 的 years）
 * @returns {number} 年度应享小时数
 */
function calcAnnualEntitlement(fullYears) {
  for (const tier of TENURE_TIERS) {
    if (fullYears >= tier.minYears) {
      return tier.hours;
    }
  }
  return 0;
}

/**
 * 求某个日期所处的季度序号（0=Q1, 1=Q2, 2=Q3, 3=Q4）。
 * @param {Date} date
 * @returns {number}
 */
function quarterIndexOf(date) {
  return Math.floor(date.getMonth() / 3);
}

/**
 * 求"某日期所在年份、某季度"的发放日期对象。
 * @param {number} year
 * @param {number} qIndex - 0..3
 * @returns {Date}
 */
function quarterStartDate(year, qIndex) {
  return new Date(year, QUARTER_START_MONTHS[qIndex], 1);
}

/**
 * 计算员工满 1 周年的日期。
 * @param {Date} hireDate
 * @returns {Date}
 */
function firstAnniversary(hireDate) {
  return new Date(
    hireDate.getFullYear() + 1,
    hireDate.getMonth(),
    hireDate.getDate()
  );
}

/**
 * 计算"首个可领取的季度发放日"。
 * 规则（已与业务确认）：员工满 1 周年后，从【下一个季度发放日】开始领取。
 *   - 若满周年当天正好是某个季度发放日（1/1、4/1、7/1、10/1），
 *     该日也算"下一个季度发放日"，当天即可领取。
 *   - 否则取满周年之后最近的季度发放日。
 * @param {Date} hireDate
 * @returns {Date} 首个可领取的发放日
 */
function firstGrantDate(hireDate) {
  const anniv = firstAnniversary(hireDate);

  // 从满周年当天所在季度开始，逐季度向后找第一个 >= 满周年日 的发放日
  let year = anniv.getFullYear();
  let qIndex = quarterIndexOf(anniv);

  // 先尝试本季度发放日
  let candidate = quarterStartDate(year, qIndex);

  // 若本季度发放日早于满周年日（如满周年是 5/20，Q2 发放日 4/1 已过），
  // 则顺延到下一个季度发放日
  while (candidate < anniv) {
    qIndex += 1;
    if (qIndex > 3) {
      qIndex = 0;
      year += 1;
    }
    candidate = quarterStartDate(year, qIndex);
  }

  return candidate;
}

/**
 * 计算在给定"年度"内，截至查询日已经发放的小时数。
 * 年度定义：与查询日同一自然年（1/1 - 12/31）。
 * 逻辑：
 *   - 一个季度要被发放，其发放日必须同时满足：
 *       (a) >= firstGrant（首次工作满周年后的首个可领取季度日）；
 *       (b) >= joinDate（本公司入职日——入职前的季度不发放）；
 *       (c) <= 查询日。
 *   - 已发放 = 满足条件的季度数 × 每季度额度。
 * @param {Date} queryDate
 * @param {Date} firstGrant - firstGrantDate 的返回值
 * @param {Date} joinDate - 本公司入职日期（发放不得早于此日）
 * @param {number} yearHours - 本年度应享小时数（可能已折算）
 * @returns {{grantedHours:number, grantedQuarters:number, perQuarter:number}}
 */
function calcGranted(queryDate, firstGrant, joinDate, yearHours) {
  const perQuarter = yearHours / QUARTERS_PER_YEAR;
  const year = queryDate.getFullYear();

  // 发放下限 = firstGrant 与 joinDate 中较晚的一个
  const lowerBound = firstGrant > joinDate ? firstGrant : joinDate;

  let grantedQuarters = 0;

  // 遍历当年 4 个季度发放日
  for (let q = 0; q < QUARTERS_PER_YEAR; q++) {
    const grantDay = quarterStartDate(year, q);

    // 该季度发放日必须：不早于发放下限 且 不晚于查询日
    if (grantDay >= lowerBound && grantDay <= queryDate) {
      grantedQuarters += 1;
    }
  }

  return {
    grantedHours: grantedQuarters * perQuarter,
    grantedQuarters,
    perQuarter,
  };
}

/**
 * 生成当年四个季度的发放明细，供表格展示。
 * 每个季度判定其状态：
 *   - "granted"：已发放（发放日 >= 下限 且 <= 查询日）
 *   - "pending"：待发放（发放日 >= 下限 但 > 查询日，即将来会发）
 *   - "blocked"：不发放（发放日 < 下限，即在本公司入职日或满周年首发日之前）
 * @param {Date} queryDate
 * @param {Date} firstGrant - 首次工作满周年后的首个可领取季度日
 * @param {Date} joinDate - 本公司入职日期
 * @param {number} perQuarter - 每季度发放小时数（本年度应享 / 4）
 * @returns {Array<{quarter:string, date:Date, hours:number, status:string, isCurrent:boolean}>}
 */
function buildQuarterDetails(queryDate, firstGrant, joinDate, perQuarter) {
  const year = queryDate.getFullYear();
  const lowerBound = firstGrant > joinDate ? firstGrant : joinDate;
  const currentQ = quarterIndexOf(queryDate);

  const details = [];
  for (let q = 0; q < QUARTERS_PER_YEAR; q++) {
    const grantDay = quarterStartDate(year, q);

    let status;
    let hours;
    if (grantDay < lowerBound) {
      // 发放日早于下限：入职前 或 未满周年，不发放
      status = "blocked";
      hours = 0;
    } else if (grantDay <= queryDate) {
      // 已到发放日：已发放
      status = "granted";
      hours = perQuarter;
    } else {
      // 未到发放日：待发放
      status = "pending";
      hours = perQuarter;
    }

    details.push({
      quarter: `Q${q + 1}`,
      date: grantDay,
      hours,
      status,
      isCurrent: q === currentQ,
    });
  }
  return details;
}

/**
 * 计算下一次发放的日期与小时数。
 * 从查询日之后，找第一个同时满足 >= firstGrant 且 >= joinDate 的季度发放日（可跨年）。
 * 注意：跨年后档位/折算可能变化，这里以"当前每季度额度"为近似展示，标注为预计值。
 * @param {Date} queryDate
 * @param {Date} firstGrant
 * @param {Date} joinDate - 本公司入职日期（发放不得早于此日）
 * @param {number} perQuarter - 每季度小时数
 * @returns {{date:Date, hours:number}}
 */
function calcNextGrant(queryDate, firstGrant, joinDate, perQuarter) {
  // 发放下限 = firstGrant 与 joinDate 中较晚的一个
  const lowerBound = firstGrant > joinDate ? firstGrant : joinDate;

  let year = queryDate.getFullYear();
  let qIndex = quarterIndexOf(queryDate);
  let candidate = quarterStartDate(year, qIndex);

  // 找第一个 > 查询日 且 >= 发放下限 的发放日
  while (candidate <= queryDate || candidate < lowerBound) {
    qIndex += 1;
    if (qIndex > 3) {
      qIndex = 0;
      year += 1;
    }
    candidate = quarterStartDate(year, qIndex);
  }

  return { date: candidate, hours: perQuarter };
}

/**
 * 计算本年度年假的失效日期：次年 6 月 30 日。
 * @param {Date} queryDate
 * @returns {Date}
 */
function calcExpiryDate(queryDate) {
  return new Date(queryDate.getFullYear() + 1, EXPIRY_MONTH, EXPIRY_DAY);
}

/**
 * 计算入职当年的"折算后应享年假"（小时）。
 * 规则（已与业务确认）：
 *   - 折算只用于本公司入职当年（入职年 == 查询年）；
 *   - 公式：当年应休 =（入职日到当年 12/31 的剩余日历天数 ÷ 365）× 全年标准额度；
 *     其中"剩余日历天数"含入职日当天，故用 12/31 减入职日再 +1；
 *   - 次年及以后：不折算，直接返回全年标准额度。
 * @param {Date} joinDate - 本公司入职日期
 * @param {Date} queryDate - 查询日期
 * @param {number} annualHours - 全年标准额度（按累计工龄档位得出）
 * @returns {{proratedHours:number, isProratedYear:boolean, remainingDays:number}}
 */
function calcProratedEntitlement(joinDate, queryDate, annualHours) {
  const isProratedYear = joinDate.getFullYear() === queryDate.getFullYear();

  // 非入职当年：享受全年标准额度，不折算
  if (!isProratedYear) {
    return { proratedHours: annualHours, isProratedYear: false, remainingDays: 0 };
  }

  // 入职当年：计算入职日到 12/31 的剩余日历天数（含入职日当天）
  const yearEnd = new Date(joinDate.getFullYear(), 11, 31);
  const remainingDays = daysBetween(joinDate, yearEnd) + 1;

  // 折算：(剩余天数 / 365) × 全年标准额度
  const proratedHours = (remainingDays / PRORATE_DAY_BASE) * annualHours;

  return { proratedHours, isProratedYear: true, remainingDays };
}

/* =========================================================
   输入校验
   ========================================================= */

/**
 * 校验用户输入。返回错误信息对象（字段名 → 错误文本）。
 * 无错误则各字段为空字符串。
 * @param {Object} input
 * @param {Date|null} input.hireDate - 首次参加工作日期
 * @param {Date|null} input.joinDate - 本公司入职日期
 * @param {Date|null} input.queryDate
 * @param {number} input.usedHours
 * @returns {{hireDate:string, joinDate:string, queryDate:string, usedHours:string, hasError:boolean}}
 */
function validateInput(input) {
  const errors = {
    hireDate: "",
    joinDate: "",
    queryDate: "",
    usedHours: "",
    hasError: false,
  };

  if (!input.hireDate) {
    errors.hireDate = "请填写首次参加工作日期";
  }
  if (!input.joinDate) {
    errors.joinDate = "请填写本公司入职日期";
  }
  if (!input.queryDate) {
    errors.queryDate = "请填写查询日期";
  }
  // 首次参加工作日期不能晚于查询日期
  if (input.hireDate && input.queryDate && input.hireDate > input.queryDate) {
    errors.queryDate = "查询日期不能早于首次参加工作日期";
  }
  // 本公司入职日期不能早于首次参加工作日期
  if (input.hireDate && input.joinDate && input.joinDate < input.hireDate) {
    errors.joinDate = "本公司入职日期不能早于首次参加工作日期";
  }
  // 本公司入职日期不能晚于查询日期
  if (input.joinDate && input.queryDate && input.joinDate > input.queryDate) {
    errors.joinDate = "本公司入职日期不能晚于查询日期";
  }
  // 已使用小时数不能为负
  if (isNaN(input.usedHours) || input.usedHours < 0) {
    errors.usedHours = "已使用小时数不能为负数";
  }

  errors.hasError = !!(
    errors.hireDate ||
    errors.joinDate ||
    errors.queryDate ||
    errors.usedHours
  );
  return errors;
}

/* =========================================================
   汇总计算：把上面各函数串起来，产出完整结果对象
   ========================================================= */

/**
 * 对正式员工执行完整计算。
 * @param {Date} hireDate - 首次参加工作日期（决定档位与发放起点）
 * @param {Date} joinDate - 本公司入职日期（决定入职当年折算）
 * @param {Date} queryDate
 * @param {number} usedHours
 * @returns {Object} 结果对象，供 UI 渲染
 */
function computeRegular(hireDate, joinDate, queryDate, usedHours) {
  // 1. 累计工龄（自首次参加工作日起算）
  const tenure = calcTenure(hireDate, queryDate);

  // 2. 全年标准额度（按查询日累计工龄的整年数判定档位）
  const annualHours = calcAnnualEntitlement(tenure.years);

  // 3. 入职当年折算：得出"本年度应享"额度（次年起等于全年标准）
  const prorate = calcProratedEntitlement(joinDate, queryDate, annualHours);
  const yearHours = prorate.proratedHours; // 本年度实际应享（可能已折算）

  // 4. 首个可领取季度发放日（发放起点仍看首次参加工作满周年）
  const firstGrant = firstGrantDate(hireDate);

  // 5. 截至查询日已发放（按本年度应享额度 / 4 作为每季度额度；
  //    发放季度不得早于本公司入职日）
  const granted = calcGranted(queryDate, firstGrant, joinDate, yearHours);

  // 6. 下次发放（同样受本公司入职日下限约束）
  const next = calcNextGrant(queryDate, firstGrant, joinDate, granted.perQuarter);

  // 6b. 四季度发放明细（供表格展示）
  const quarterDetails = buildQuarterDetails(
    queryDate,
    firstGrant,
    joinDate,
    granted.perQuarter
  );

  // 7. 剩余可用（已发放 − 已使用，不小于 0）
  const remaining = Math.max(0, granted.grantedHours - usedHours);

  // 8. 失效日期与剩余天数
  const expiryDate = calcExpiryDate(queryDate);
  const daysToExpiry = daysBetween(queryDate, expiryDate);

  // 9. 当前季度序号（用于展示 Q1..Q4）
  const currentQuarter = quarterIndexOf(queryDate) + 1;

  return {
    tenure,
    annualHours,                       // 全年标准额度
    annualDays: annualHours / HOURS_PER_DAY,
    proratedHours: yearHours,          // 本年度应享（折算后）
    proratedDays: yearHours / HOURS_PER_DAY,
    isProratedYear: prorate.isProratedYear,
    remainingCalendarDays: prorate.remainingDays,
    firstGrant,
    grantedHours: granted.grantedHours,
    grantedQuarters: granted.grantedQuarters,
    perQuarter: granted.perQuarter,
    nextGrantDate: next.date,
    nextGrantHours: next.hours,
    quarterDetails,
    usedHours,
    remainingHours: remaining,
    expiryDate,
    daysToExpiry,
    currentQuarter,
  };
}

/* =========================================================
   DOM 交互层
   ========================================================= */

// 缓存常用 DOM 引用
const el = {
  employeeType: document.getElementById("employeeType"),
  regularFields: document.getElementById("regularFields"),
  hireDate: document.getElementById("hireDate"),
  joinDate: document.getElementById("joinDate"),
  queryDate: document.getElementById("queryDate"),
  usedHours: document.getElementById("usedHours"),
  calcBtn: document.getElementById("calcBtn"),

  // 错误提示
  hireDateError: document.getElementById("hireDateError"),
  joinDateError: document.getElementById("joinDateError"),
  queryDateError: document.getElementById("queryDateError"),
  usedHoursError: document.getElementById("usedHoursError"),

  // 结果区
  resultSection: document.getElementById("resultSection"),
  internNotice: document.getElementById("internNotice"),
  overviewCard: document.getElementById("overviewCard"),
  quarterCard: document.getElementById("quarterCard"),
  usageCard: document.getElementById("usageCard"),
  expiryCard: document.getElementById("expiryCard"),

  // 结果数值
  tenureText: document.getElementById("tenureText"),
  annualText: document.getElementById("annualText"),
  proratedText: document.getElementById("proratedText"),
  currentQuarterText: document.getElementById("currentQuarterText"),
  grantedText: document.getElementById("grantedText"),
  nextGrantDateText: document.getElementById("nextGrantDateText"),
  nextGrantHoursText: document.getElementById("nextGrantHoursText"),
  quarterTableBody: document.getElementById("quarterTableBody"),
  usedText: document.getElementById("usedText"),
  remainingText: document.getElementById("remainingText"),
  expiryDateText: document.getElementById("expiryDateText"),
  daysToExpiryText: document.getElementById("daysToExpiryText"),
};

/**
 * 将小时数格式化为 "X 小时（Y 天）" 的展示文本。
 * 折算后小时/天数可能带小数，统一最多保留一位小数并去掉多余的 .0。
 * @param {number} hours
 * @returns {string}
 */
function formatHours(hours) {
  const days = hours / HOURS_PER_DAY;
  const round1 = (n) => (Number.isInteger(n) ? n : Number(n.toFixed(1)));
  return `${round1(hours)} 小时（${round1(days)} 天）`;
}

/**
 * 状态码 → 中文文案与 CSS 类的映射。
 */
const STATUS_META = {
  granted: { text: "已发放", cls: "status-granted" },
  pending: { text: "待发放", cls: "status-pending" },
  blocked: { text: "不发放", cls: "status-blocked" },
};

/**
 * 渲染四季度发放明细表。
 * @param {Array} details - buildQuarterDetails 的返回值
 */
function renderQuarterTable(details) {
  const rows = details
    .map((d) => {
      const meta = STATUS_META[d.status];
      // 已发放/待发放显示小时数，不发放显示 "—"
      const hoursText = d.status === "blocked" ? "—" : `${d.hours} 小时`;
      const currentClass = d.isCurrent ? ' class="current-quarter"' : "";
      return `
        <tr${currentClass}>
          <td>${d.quarter}</td>
          <td>${formatDate(d.date)}</td>
          <td>${hoursText}</td>
          <td><span class="status-badge ${meta.cls}">${meta.text}</span></td>
        </tr>`;
    })
    .join("");
  el.quarterTableBody.innerHTML = rows;
}

/**
 * 清空所有错误提示文本。
 */
function clearErrors() {  el.hireDateError.textContent = "";
  el.joinDateError.textContent = "";
  el.queryDateError.textContent = "";
  el.usedHoursError.textContent = "";
}

/**
 * 根据员工类型切换输入字段的显示。
 */
function toggleEmployeeFields() {
  const isIntern = el.employeeType.value === "intern";
  // 实习生隐藏入职相关字段
  el.regularFields.classList.toggle("hidden", isIntern);
}

/**
 * 主流程：读取输入 → 校验 → 计算 → 渲染。
 */
function handleCalculate() {
  clearErrors();

  const isIntern = el.employeeType.value === "intern";

  // ---- 实习生：直接显示提示，不计算 ----
  if (isIntern) {
    el.resultSection.classList.remove("hidden");
    el.internNotice.classList.remove("hidden");
    // 隐藏其他结果卡片
    el.overviewCard.classList.add("hidden");
    el.quarterCard.classList.add("hidden");
    el.usageCard.classList.add("hidden");
    el.expiryCard.classList.add("hidden");
    return;
  }

  // ---- 正式员工 ----
  const input = {
    hireDate: parseDate(el.hireDate.value),
    joinDate: parseDate(el.joinDate.value),
    queryDate: parseDate(el.queryDate.value),
    usedHours: parseFloat(el.usedHours.value),
  };

  // 校验
  const errors = validateInput(input);
  if (errors.hasError) {
    el.hireDateError.textContent = errors.hireDate;
    el.joinDateError.textContent = errors.joinDate;
    el.queryDateError.textContent = errors.queryDate;
    el.usedHoursError.textContent = errors.usedHours;
    return; // 有错误则不渲染结果
  }

  // 计算
  const r = computeRegular(
    input.hireDate,
    input.joinDate,
    input.queryDate,
    input.usedHours
  );

  // ---- 渲染结果 ----
  el.resultSection.classList.remove("hidden");
  el.internNotice.classList.add("hidden");
  el.overviewCard.classList.remove("hidden");
  el.quarterCard.classList.remove("hidden");
  el.usageCard.classList.remove("hidden");
  el.expiryCard.classList.remove("hidden");

  // 概览
  el.tenureText.textContent = `${r.tenure.years} 年 ${r.tenure.months} 个月`;
  el.annualText.textContent = formatHours(r.annualHours);
  // 本年度应享（折算后）：入职当年附带说明剩余天数
  if (r.isProratedYear) {
    el.proratedText.textContent =
      `${formatHours(r.proratedHours)} · 剩余 ${r.remainingCalendarDays} 天折算`;
  } else {
    el.proratedText.textContent = formatHours(r.proratedHours);
  }

  // 季度发放
  el.currentQuarterText.textContent = `Q${r.currentQuarter}`;
  el.grantedText.textContent = formatHours(r.grantedHours);
  el.nextGrantDateText.textContent = formatDate(r.nextGrantDate);
  el.nextGrantHoursText.textContent = `${r.nextGrantHours} 小时`;
  // 四季度发放明细表
  renderQuarterTable(r.quarterDetails);

  // 使用情况
  el.usedText.textContent = `${r.usedHours} 小时`;
  el.remainingText.textContent = formatHours(r.remainingHours);

  // 有效期
  el.expiryDateText.textContent = formatDate(r.expiryDate);
  // 距失效剩余天数：小于 30 天时高亮提醒
  if (r.daysToExpiry <= 30 && r.daysToExpiry >= 0) {
    el.daysToExpiryText.innerHTML =
      `<span class="expiry-warning">${r.daysToExpiry} 天（即将失效）</span>`;
  } else if (r.daysToExpiry < 0) {
    el.daysToExpiryText.textContent = "已过失效日期";
  } else {
    el.daysToExpiryText.textContent = `${r.daysToExpiry} 天`;
  }
}

/**
 * 初始化：设置默认值、绑定事件。
 */
function init() {
  // 查询日期默认今天
  const today = new Date();
  el.queryDate.value = formatDate(today);

  // 绑定事件
  el.calcBtn.addEventListener("click", handleCalculate);
  el.employeeType.addEventListener("change", toggleEmployeeFields);

  // 初始按类型显示字段
  toggleEmployeeFields();
}

// 页面加载后初始化
document.addEventListener("DOMContentLoaded", init);
