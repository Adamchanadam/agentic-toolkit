// dispatch-brief-gate — Claude Code PreToolUse hook.
// A delegated agent starts without the dispatcher's context, so its brief must be self-contained.
//
// Checks:
//   - Agent / Task (new sub-agent) and tools whose name ends with `start_session` (with a prompt, not a fork):
//     the brief must cover nine items: goal, scope and exclusions, sources, inputs and progress,
//     permissions, first step, completion criteria, stop conditions, what to return.
//     Review / audit briefs must also ask for evidence and impact per finding.
//   - SendMessage (follow-up to an existing agent or session): only checks for references to context
//     the recipient cannot see (e.g. "as discussed above").
// Skipped: forks (they inherit the conversation), title-only offers, built-in helper agents.
// Keyword-based only: it catches an item that is missing entirely, not one written too thinly.
// If an item truly does not apply, say so in one line (e.g. "Permissions: read-only").
// Blocks with exit code 2 (reason on stderr). Unreadable input passes (fail open).
//
// Settings (environment variables):
//   DISPATCH_BRIEF_GATE=off        disable the check
//   DISPATCH_BRIEF_GATE_LANG=en|zh force message language (default: follows the brief's language)
import { readFileSync } from 'node:fs';

if (/^(off|0|false|disable[d]?)$/i.test(process.env.DISPATCH_BRIEF_GATE || '')) process.exit(0);

let input;
try { input = JSON.parse(readFileSync(0, 'utf8')); } catch { process.exit(0); }
const tool = String((input && input.tool_name) || '');
const ti = (input && input.tool_input) || {};

let brief = '';
let full = true; // new agent: all nine items; follow-up: unseen-context check only
if (tool === 'Agent' || tool === 'Task') {
  const type = String(ti.subagent_type || '');
  if (['fork', 'web-fetch', 'claude-code-guide', 'statusline-setup'].includes(type)) process.exit(0);
  brief = String(ti.prompt || '');
} else if (/start_session$/.test(tool)) {
  if (ti.context === 'fork') process.exit(0);
  if (!ti.prompt) process.exit(0);
  brief = String(ti.prompt || '') + '\n' + String(ti.background || '');
} else if (tool === 'SendMessage') {
  brief = String(ti.message || '');
  full = false;
} else {
  process.exit(0);
}
if (!brief.trim()) process.exit(0);

const forced = String(process.env.DISPATCH_BRIEF_GATE_LANG || '').toLowerCase();
const zh = forced === 'zh' ? true : forced === 'en' ? false : /[一-鿿]/.test(brief);
const t = (en, cn) => (zh ? cn : en);

const problems = [];

// 1. References to context the recipient cannot see
const UNSEEN = /按上文|如上文|見上文|同上文|如上所述|如前所述|照上次|同上次|上次講的|之前講的|之前說的|前面講的|依先前討論|如之前討論|按之前的?做法|as discussed|as mentioned (above|before|earlier)|see above|per (our|the) (previous|earlier) (discussion|conversation)|like (last time|before)|same as before/i;
const m = brief.match(UNSEEN);
if (m) problems.push(t(
  `refers to context the recipient cannot see ("${m[0]}"): write out what it refers to`,
  `引用了收件者看不到的上下文（「${m[0]}」）：把所指的內容逐句寫出來`));

// 2. Nine items for a new agent
if (full) {
  const CHECKS = [
    { en: 'goal (what to do or answer)', zh: '目標（要做甚麼、要答甚麼）',
      re: /目標|任務|要答|要做|問題[:：]|\bgoal|objective|\btask\b|purpose|question[:：]/i },
    { en: 'scope and exclusions (what to do, what not to do)', zh: '範圍及排除（做甚麼、不做甚麼）',
      re: /範圍|排除|不做|不包括|不處理|只做|只查|只改|scope|exclud|non-goals?|only (do|check|change|edit|read|look)/i },
    { en: 'sources (each file, URL or data to read)', zh: '真源（逐個列明要讀的檔、網址或資料）',
      re: /真源|來源|原始資料|先讀|要讀|讀齊|[A-Za-z]:[\\/]|`[^`\n]*[\\/][^`\n]*`|https?:\/\/|sources?[:：]|read first|read these|inputs?[:：]|files?[:：]|paths?[:：]/i },
    { en: 'inputs and progress (current state, what is done; write "not started" for new work)', zh: '輸入及進度（現況、已做了甚麼；新工作寫「未開始」）',
      re: /進度|已完成|已做|已有|現況|現時|目前|背景|未開始|background|progress|status|current state|context[:：]|so far|not started|already (done|did|tried)/i },
    { en: 'permissions (may read, may write, must not do)', zh: '權限（准讀、准寫、不准做的事）',
      re: /權限|不准|只准|只讀|唯讀|准讀|准寫|可寫|不可|只可|不要改|read-only|may (write|edit|modify)|must not|do not|don't|permission|not allowed|allowed to/i },
    { en: 'first step (what to do first)', zh: '第一步（開工先做甚麼）',
      re: /第一步|首先|開工|先做|先讀|first step|start (by|with)|begin (by|with)|step 1\b|first,/i },
    { en: 'completion criteria (when it is done, how it is accepted)', zh: '完成標準（怎樣才算做完、怎樣驗收）',
      re: /完成標準|完成條件|完成即停|做完|驗收|交付|算過|done when|definition of done|acceptance|deliverable|success criteria|complete when|finished when/i },
    { en: 'stop conditions (where to stop, when to stop and report)', zh: '停止條件（做到哪裏停、遇到甚麼要停下回報）',
      re: /停止|停下|即停|停線|為止|做完即|完成即|stop (when|if|at|and|condition)|stop[:：]|halt|if (you are )?blocked|escalate/i },
    { en: 'what to return (content, location, format)', zh: '交回（交回甚麼、寫到哪裏、甚麼格式）',
      re: /交回|回報|報告|寫到|寫入|輸出|只寫|回覆|\breturn|\breport|output|reply with|respond with/i },
  ];
  for (const c of CHECKS) if (!c.re.test(brief)) problems.push(t(`missing ${c.en}`, `缺${c.zh}`));

  // Review briefs: each finding needs evidence and impact, judged by the dispatcher
  if (/審閱|反審|覆核|評審|審查|找錯|找缺陷|review|audit/i.test(brief)) {
    if (!/證據|出處|檔:行|行號|原文|evidence|cite|citation|line number|file:line|quote/i.test(brief))
      problems.push(t('review brief does not ask for evidence per finding (source, file:line or quote)',
        '審閱類派工未要求每項發現附證據（出處、檔:行或原文）'));
    if (!/影響|嚴重|後果|impact|severity|consequence/i.test(brief))
      problems.push(t('review brief does not ask for the impact of each finding', '審閱類派工未要求每項發現寫明影響'));
  }
}

if (!problems.length) process.exit(0);
process.stderr.write(zh
  ? `dispatch-brief-gate 擋下：收件的代理沒有你的上下文（無狀態），${full ? '派工說明' : '續派訊息'}有以下問題：\n- ${problems.join('\n- ')}\n` +
    `補齊後重新派：目標、範圍及排除、逐個列明的真源位置、輸入及進度、權限、第一步、完成標準、停止及回報條件；不用「按上文」或未定義的簡稱；只給原始資料及問題，不給你的結論。\n` +
    `某項真的不適用，照實寫一句（例如「權限：只讀，不寫任何檔」），不要改寫字眼來繞過這個檢查。\n`
  : `dispatch-brief-gate blocked this: the receiving agent has none of your context, and the ${full ? 'brief' : 'follow-up message'} has these problems:\n- ${problems.join('\n- ')}\n` +
    `Resend with: goal, scope and exclusions, each source location, inputs and progress, permissions, first step, completion criteria, stop and report conditions. Do not say "as above" or use undefined abbreviations; give raw material and questions, not your conclusions.\n` +
    `If an item truly does not apply, say so in one line (e.g. "Permissions: read-only, write no files"); do not reword to slip past this check.\n`);
process.exit(2);
