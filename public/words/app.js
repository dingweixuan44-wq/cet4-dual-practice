/* ==========================================================================
   词间 · WORDSPACE  —  app.js
   纯前端、离线可用（file:// 直接打开即可运行）

   相对旧版的修复：
   1. 选择模式按钮对比度（旧版浅底浅字，选了看不见）
   2. 中译英方向（旧版读取 w.__reverse 但从未赋值）
   3. 正确率恒为 0（旧版 sess.asked / sess.right 从未累加）
   4. 「连续答对 2 次」真正实现（错词回到队列，需连对才推进阶段）
   5. 导出按钮不再 append 进 .hero-row 破坏 flex 布局
   6. 移除阻塞渲染的 Google Fonts，改为系统字体栈
   7. 词库不足 4 词时不再出现 "—" 占位选项
   ========================================================================== */
(function () {
  'use strict';

  /* ------------------------------------------------------------------ *
   * 0. 工具
   * ------------------------------------------------------------------ */
  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
  const clamp = (n, a, b) => Math.min(b, Math.max(a, n));
  const uid = () => 'w' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;   // 只用 textContent，绝不拼 innerHTML
    return n;
  }
  function icon(path, vb) {
    const NS = 'http://www.w3.org/2000/svg';
    const s = document.createElementNS(NS, 'svg');
    s.setAttribute('viewBox', vb || '0 0 24 24');
    s.setAttribute('aria-hidden', 'true');
    const p = document.createElementNS(NS, 'path');
    p.setAttribute('d', path);
    s.appendChild(p);
    return s;
  }
  function shuffle(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }
  const dayKey = (d) => {
    const t = d || new Date();
    return t.getFullYear() + '-' + String(t.getMonth() + 1).padStart(2, '0') + '-' + String(t.getDate()).padStart(2, '0');
  };
  const todayKey = () => dayKey();
  const DAY = 86400000;
  const MODE_NAMES = { card: '闪卡', choice: '选择', spell: '拼写', listen: '听音', sentence: '造句' };

  /* ------------------------------------------------------------------ *
   * 1. 内置词库（IPA 已核对，避免旧版错音标）
   * ------------------------------------------------------------------ */
  // ★ 2026-10-19 phone-d 改：换成用户真实错词（来自英语台账 10-14 / 10-18）
  const SEED = window.WORDS_SEED || [];

  /* ------------------------------------------------------------------ *
   * v56 两级标准 · 分级 / 锚点 / 易混隔离 / 重置队列（纯函数，可离线测）
   * ------------------------------------------------------------------ */
  // 分级：P 级在表里为 P，否则为 R。服务端不存 tier，客户端派生。
  // 降级为 R-only 的词（P 级词卡住超 7 天后手动降级）：只要求识别，不拼写。
  function tierOfEn(en) {
    if (Array.isArray(db.rOnly) && db.rOnly.indexOf(en) >= 0) return 'R';
    return P_LEVEL_SET.has(en) ? 'P' : 'R';
  }
  function tierOf(w) { return tierOfEn(w && w.en); }

  // 按英文找词（3852 词线性查找足够，重置队列等低频调用用它）。
  function getWord(en) { return db.words.find((w) => w.en === en) || null; }

  // 区分锚点：优先查表；没有的用词库 hook；再没有用音节切分兜底。
  function anchorFor(w) {
    if (!w) return '';
    if (RESET_ANCHORS[w.en]) return RESET_ANCHORS[w.en];
    if (w.hook) return w.hook;
    const sp = syllableSplit(w.en);
    return sp.indexOf('-') > 0 ? ('拼写 ' + sp + ' → ' + (w.zh || '')) : '';
  }


  // v66 钩子重构：一词一锚点。优先计算机/专业场景句，其次词结构，最后谐音；
  // 锚点必须一句话能复述，编码时出声说一遍。难词换锚诊断，不再机械回插。
  const ANCHOR_V66 = {
    generate: '程序 generate 一份报告 = 生成',
    efficient: '算法 efficient = 又快又省内存，效率高',
    effective: '药 effective = 有效果（不谈快慢）；efficient 谈效率',
    adequate: '内存 adequate = 够用就行，不多',
    sufficient: 'sufficient = 足够（正式版 adequate）',
    appropriate: '选 appropriate 的数据结构 = 合适的',
    essential: 'essence（本质）+ al = 本质必需的',
    adopt: 'adOpt：o 像选项 = 领养/采用一个选项',
    adapt: 'adApt：a = adjust 调整 = 适应',
    evidence: 'e-vidence 像 video 录像 = 证据',
    complex: 'com-plex 很多层叠在一起 = 复杂的',
    frequent: 'frequent 刷新 = 频繁的',
    obvious: 'ob-vious 摆在眼前 = 明显的',
    previous: 'pre（前）+ vious = 之前的',
    significant: 'sign（标志）+ ificant = 有标志意义的 = 重要的',
    accurate: 'ac-curate 精心照料到准 = 精确的',
    consequence: 'con-sequence 顺序接下去的结果 = 后果',
    opportunity: 'oppor-tunity 港口开船的时机 = 机会',
    strategy: 'strat-egy 打仗的谋划 = 策略',
    tendency: 'tend（倾向）+ ency = 趋势',
    influence: 'in-fluence 流进来影响你 = 影响',
    resource: 're-source 重新取的源头 = 资源',
    environment: 'environ（环绕）+ ment = 环境',
    challenge: 'challenge 下战书 = 挑战',
    approach: 'ap-proach 走近 = 方法/接近',
    attitude: 'atti-tude 摆出的姿态 = 态度',
    factor: 'fact（事实）+ or = 因素',
    aspect: 'a-spect 看的一面 = 方面',
    ability: 'able（能）+ ity = 能力',
    benefit: 'bene（好）+ fit = 好处',
    determine: 'de-term-ine 定下期限 = 决定',
    establish: 'e-stablish 站稳 = 建立',
    expand: 'ex-pand 向外摊开 = 扩张',
    identify: 'identity（身份）+ fy = 识别身份',
    maintain: 'main-tain 用手握住不放 = 维持',
    obtain: 'ob-tain 拿到手 = 获得',
    participate: 'part（部分）+ icipate = 参与',
    reduce: 're-duce 往回拉 = 减少',
    survive: 'sur（上）+ vive（活）= 活下来',
    compare: 'com-pare 并排看 = 比较',
    concentrate: 'con-centrate 集中到中心 = 专注',
    contribute: 'con-tribute 一起上贡 = 贡献',
    foundation: 'found（地基）+ ation = 基础',
    reform: 're-form 重新成形 = 改革',
    unite: 'uni（一）+ te = 联合',
    improve: 'im-prove 证明变好 = 改善',
    achieve: 'a-chieve 拿到头 = 达成',
    universe: 'uni（一）+ verse = 宇宙',
    noticeable: 'notice（注意到）+ able = 显眼的',
    loose: 'loose 两个 o 松开 = 松的；lose 一个 o 丢了 = 失去',
    lose: 'lose 一个 o 丢了 = 失去；loose 两个 o = 松的'
  };
  function anchorV66(w) {
    if (!w) return '';
    if (ANCHOR_V66[w.en]) return ANCHOR_V66[w.en];
    return anchorFor(w);
  }
  // v66 高频序：CET-4 高频词表序，未收录词排后面（字母序兜底，不再扎堆首编）。
  // v67 自编联想：存 db.stats.associations 随进度同步（服务端 stats 原样存，免重启 API）
  function assocV67(en){ return ((db.stats||{}).associations||{})[en]||''; }
  function saveAssocV67(en,txt){ db.stats=db.stats||{}; db.stats.associations=db.stats.associations||{}; if(txt) db.stats.associations[en]=String(txt).slice(0,200); else delete db.stats.associations[en]; if(typeof save==='function') save(); }
  // v68 故事救援：复习先无提示作答，答错才显示自己编的故事（答对永不显示，防拐杖）。
  function rescueV68(w){ const a=w?assocV67(w.en):''; return a?(' 你的故事救援：'+a):''; }
  // ★ v72 解析区（答错 / 点「不会，直接看答案」后才由 grade() 渲染，答前
  //   DOM 里是空的、不存在）：呈现顺序按用户定版——
  //   ① 有已存画面（stats.associations，pullProgress 合并下来的联想）
  //      先显示画面，这是复习卡的联想救援（编码流有三段链救援，复习流
  //      v72 才补上）；② 没画面时给「让 Muse 给画面」按钮，复用 v70 的
  //      POST /api/study/hook-request 通道，当场求一个，不阻塞；
  //   ③ 词根「错点/锚点」降为次要小字，排在画面之后（且答前绝不出现，
  //      见 renderCard 的 v72 门控）。
  function askSceneV72(w, btn) {
    try {
      fetch('/api/study/hook-request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ en: w.en })
      }).then((r) => {
        if (r && r.status === 401 && typeof showAdminLoginBanner === 'function') showAdminLoginBanner();
      }).catch(() => {});
    } catch (e) {}
    if (btn) { btn.disabled = true; btn.textContent = '已记下，等 Muse 配画面'; }
    toast('已记下：Muse 会给「' + w.en + '」配画面。');
  }
  function showPostAnswerV72(w) {
    const box = $('#post-answer-v72');
    if (!box || !w) return;
    box.textContent = '';
    const scene = assocV67(w.en);
    if (scene) {
      const d = el('div', 'pa-scene', '🖼 你的画面：' + scene);
      d.style.cssText = 'font-size:15px;line-height:1.6;margin:4px auto;max-width:560px;';
      box.appendChild(d);
    } else {
      const b = el('button', 'outline-button', '让 Muse 给画面');
      b.type = 'button';
      b.addEventListener('click', () => askSceneV72(w, b));
      box.appendChild(b);
    }
    const anc = anchorFor(w);
    if (anc) {
      const a = el('div', 'pa-anchor', '错点（词根拆解，仅供参考）：' + anc);
      a.style.cssText = 'font-size:12px;line-height:1.5;opacity:.6;margin-top:6px;';
      box.appendChild(a);
    }
  }
  // v71 单词标记/留言：数据在服务端 data/word-notes.json（启动拉一次
  // 缓存，GET /api/study/word-notes）；「老记不住」标记切换走
  // POST /api/study/word-mark，留言走 POST /api/study/word-note，
  // 成功后同步本地缓存。未登录（401）弹既有登录横幅，不阻塞学习。
  let wordNotesV71 = { marks: {}, notes: [] };
  let wordNotesLoadingV71 = false;
  function loadWordNotesV71() {
    if (wordNotesLoadingV71) return;
    wordNotesLoadingV71 = true;
    try {
      fetch('/api/study/word-notes', { credentials: 'same-origin' })
        .then((r) => (r && r.ok ? r.json() : null))
        .then((j) => { if (j && j.ok && j.store) wordNotesV71 = { marks: j.store.marks || {}, notes: j.store.notes || [] }; })
        .catch(() => {})
        .then(() => { wordNotesLoadingV71 = false; });
    } catch (e) { wordNotesLoadingV71 = false; }
  }
  function isStubbornV71(en) { const m = (wordNotesV71.marks || {})[en]; return !!(m && m.stubborn); }
  function notesForV71(en) { return (wordNotesV71.notes || []).filter((x) => x && x.en === en); }
  function stubbornBadgeV71(en) {
    const b = el('span', 'wn-badge', '📌 老记不住');
    b.setAttribute('data-en', en);
    b.style.cssText = 'display:inline-block;margin-left:8px;padding:1px 8px;border-radius:999px;background:#5a3b12;color:#ffd98a;font-size:12px;vertical-align:middle;';
    return b;
  }
  function syncBadgesV71(en) {
    try {
      document.querySelectorAll('.wn-badge').forEach((n) => { if (n.getAttribute('data-en') === en) n.remove(); });
      if (isStubbornV71(en)) {
        const anchor = document.getElementById('study-word');
        if (anchor && anchor.parentNode) anchor.parentNode.insertBefore(stubbornBadgeV71(en), anchor.nextSibling);
      }
    } catch (e) {}
  }
  function postStudyV71(path, body, onOk) {
    try {
      fetch(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify(body)
      }).then((r) => {
        if (r && r.status === 401) { if (typeof showAdminLoginBanner === 'function') showAdminLoginBanner(); return null; }
        return r ? r.json() : null;
      }).then((j) => { if (j && j.ok && onOk) onOk(j); }).catch(() => {});
    } catch (e) {}
  }
  // 卡片底部小工具条：老记不住开关 + 已有留言 + 留言输入框。
  function wordToolsV71(w) {
    const box = el('div', 'wn-tools');
    box.style.cssText = 'margin:14px auto 0;max-width:440px;text-align:center;border-top:1px dashed var(--line,#3a4152);padding-top:10px;';
    const markB = el('button', 'outline-button', '');
    markB.type = 'button';
    const paintMark = () => { markB.textContent = isStubbornV71(w.en) ? '📌 已标「老记不住」（点一下取消）' : '📌 标记：老记不住'; };
    paintMark();
    markB.addEventListener('click', () => {
      const next = !isStubbornV71(w.en);
      postStudyV71('/api/study/word-mark', { en: w.en, stubborn: next }, () => {
        if (next) wordNotesV71.marks[w.en] = { stubborn: true, ts: Date.now() };
        else delete wordNotesV71.marks[w.en];
        paintMark();
        syncBadgesV71(w.en);
        toast(next ? '已标记「' + w.en + '」老记不住，Muse 会盯着它。' : '已取消「' + w.en + '」的老记不住标记。');
      });
    });
    box.appendChild(markB);
    const listBox = el('div', 'wn-notes');
    const paintNotes = () => {
      listBox.textContent = '';
      notesForV71(w.en).forEach((n) => {
        const d = el('div', 'wn-note', '📝 ' + n.note);
        d.style.cssText = 'font-size:13px;line-height:1.5;margin:4px 0;opacity:.85;text-align:left;';
        listBox.appendChild(d);
      });
    };
    paintNotes();
    box.appendChild(listBox);
    const row = el('div');
    row.style.cssText = 'display:flex;gap:8px;justify-content:center;margin-top:6px;';
    const inp = el('input', 'wn-input');
    inp.type = 'text';
    inp.maxLength = 500;
    inp.placeholder = '给 Muse 留言：这个词哪里卡……';
    inp.autocomplete = 'off';
    inp.style.cssText = 'flex:1;max-width:320px;font-size:14px;padding:8px 10px;border-radius:10px;border:1px solid var(--line,#3a4152);background:var(--card,#171b24);color:inherit;';
    const sendB = el('button', 'outline-button', '留言给 Muse');
    sendB.type = 'button';
    const send = () => {
      const v = (inp.value || '').trim();
      if (!v) { toast('先写一句留言再发。'); return; }
      postStudyV71('/api/study/word-note', { en: w.en, note: v }, (j) => {
        if (j.note) wordNotesV71.notes.push(j.note);
        inp.value = '';
        paintNotes();
        toast('留言存好了，Muse 会看。');
      });
    };
    sendB.addEventListener('click', send);
    inp.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') send(); });
    inp.addEventListener('click', (e) => e.stopPropagation());
    row.appendChild(inp);
    row.appendChild(sendB);
    box.appendChild(row);
    return box;
  }
  // v68 故事验证组（验证周专用）：高频序前 5 个未学词，独立入口——不走 v66 新词闸门、不动 due 队列与当前批次。
  const STORY_GROUP_V68 = ['account','acquire','act','action','active'];
  function silentV67(){ try{return localStorage.getItem('words-silent-v67')==='1';}catch(e){return false;} }
  function channelV67(w,ok,fuzzy,ms){ db.stats=db.stats||{}; const ch=sess.mode==='listen'?'listen':(sess.dir==='zh2en'?'zh2en':'en2zh'); const c=db.stats.channels=db.stats.channels||{}; const d=c[ch]=c[ch]||{total:0,right:0,fuzzy:0,ms:0}; d.total++; if(ok)d.right++; if(fuzzy)d.fuzzy++; d.ms+=ms||0; if(!ok&&!fuzzy){ const e=db.stats.errorCauses=db.stats.errorCauses||{}; const k=ch==='listen'?'音不识':(ms>15000?'太慢':'义混/没记牢'); e[k]=(e[k]||0)+1; } }
  const FREQ_RANK = new Map(('ability able abroad accept access accident account achieve acquire act action active activity actual adapt add addition address adequate adjust administration admit adopt adult advance advantage advice affect afford afraid agency agenda agree aid aim alarm album alcohol alive allow almost alone alter alternative although amount analyse analysis ancient anger angle announce annual another answer anticipate anxiety apart apparent appeal appearance application apply appointment approach appropriate approval architecture area argue arise arrangement arrest arrival article artificial artist aspect assess asset assign assist associate assume atmosphere attach attempt attend attitude attract audience author automatic available average avoid award aware background balance ban band bank barrier base basic basis battle bear beat beauty become benefit besides betray beyond bill biology birth blame blank blind block blood blow board boat bomb bond bone book boost border borrow boss bother bound brain branch brave bread break breath bridge brief bright bring broad broadcast budget build burden burn bury business busy button calculate call calm campaign campus cancel candidate capable capacity capital capture career careful carpet carry case cash cast casual catch category cause cease celebrate cell central century ceremony certain chain challenge champion chance change channel chapter character charge chart cheap check chemical chest chief choice choose circumstance cite citizen civil claim class classic classroom clear client climate climb clock close cloth cloud coach coast code collapse colleague collect college colour combine comfort command comment commercial common communicate community company compare compete complain complete complex component compose computer concentrate concept concern conclude condition conduct conference confidence confirm conflict confuse connect conscious consensus consequence conservative consider consist constant consult contact contain contemporary content contest context contract contrary contrast contribute control convenient conversation convert cook cool cope copy core correct cost cotton couch council count county couple course court cover crack crash create credit crew crime crisis criterion critic crop cross crowd crucial culture cup curious current curtain curve custom cycle daily damage dance danger dare data date debate debt decade decide decision declare decline decorate decrease defeat defend define definitely degree delay deliver demand democracy demonstrate dense deny department depend deposit depression derive describe desert design desire desk despite destroy detail detect determine develop device diagram dialogue die diet differ difficult dig dimension dinner direct direction dirt disability disagree disappear disaster discipline discount discover discuss disease dish dismiss display distance distribute district divide doctor document domain donate door dose double doubt download dozen draft drag drama draw dream dress drift drill drink drive drop drown drug drum dry due dull dump dust duty dynamic eager early earn earth ease easily east economic economy edge edit education effect efficient effort egg either elder elect electric element eliminate elite elsewhere embrace emerge emergency emotion emphasis empire employ empty enable encounter end enemy energy enforce engage engine enhance enjoy enormous ensure enter entire entry environment episode equal equipment era error escape especially essay essential establish estate estimate ethics evaluate even event evidence evil exact examine example exceed exchange excite excuse exercise exhibit exist exit expand expect expense experience experiment expert explain explode export expose express extend extra extreme facility factor fade fail fair faith fall false familiar famous fancy farm fashion fat fate fault favour fear feather feature february fee feed feel fellow fence festival fetch fever few fibre fiction field fierce figure file fill film final finance find fine finger finish fire firm first fiscal fish fit fitness fix flag flame flash flat flavour flee flesh flight float flood floor flour flow fluent focus folk follow fond food foot force foreign forest forget forgive formal former forth fortune forward found frame framework free freeze frequency frequent fresh friend frog front frost fruit fuel fulfill fun function fund fundamental funny furniture further future gain gallery game gap garage garbage garden gas gather gaze gear gender gene general generate generous genius genre gentle genuine gesture ghost giant gift girl give glad glance glass global glory glove goal goat god gold golf good govern grab grade gradual grain grand grant grape grasp grass grateful grave gravity great green greet grey grief grin grip grocery ground group grow growth guarantee guard guess guest guide guilty guitar gun habit habitat hair half hall hand handle hang happen happy harbour hard harm harvest hat hate have hazard head health hear heart heat heavy height helicopter hell hello helmet help hence herb here hero hesitate hidden high highlight highway hill hint hire history hit hobby hockey hold hole holiday hollow holy home honest honour hook hope horizon horn horror horse hospital host hotel hour house however huge human humour hunt hurry hurt husband hypothesis ice icon idea ideal identify identity ignore illegal illness image imagine immediate immigrant immune impact implement imply import impose improve incentive incident include income increase indeed index indicate individual industrial industry infant infection inflation influence inform ingredient initial initially injury inner input inquiry insect inside insight insist inspire install instance instant instead institution instruction insurance intellectual intelligence intend intense interaction interest internal international internet interpret interrupt interval interview introduce invent invest investigate invite involve iron island issue item jacket january jazz jealous jeans jet jewel job join joint joke journal journey joy judge juice jump junior jury just keep key kick kid kill kind kingdom kiss kit kitchen knee knife knock know label labour lack ladder lady lake lamp land landscape lane language lap large largely laser last late later laugh launch law layer lazy lead leaf league lean learn least leather leave lecture left leg legal leisure lemon lend length lens less lesson let level liberal library licence life lift light like likely limit line link lion lip liquid list listen literature little live load loan local locate lock log lonely long look loose lose loss lot loud lounge love lower luck luggage lunch lung luxury machine mad magic mail main maintain major make male mall manage manner manufacturer many map march margin marine mark market marriage married mask mass master match material mathematics matter maximum may maybe meal mean measure meat mechanism media medical medium meet member memory mental mention menu mere merely mess metal method middle might mild milk mill mind mine minimum minor minute miracle mirror miss mission mistake mix mode model modest modify mom moment monitor month mood moon moral more moreover morning most mostly mother motion motor mount mouse mouth move movie much multiple murder muscle museum music must mutual mystery myth naked name narrow nation native natural near neat necessary neck need negative neglect negotiate neighbour neither nerve nervous nest net network never nevertheless new news newspaper next nice night noble nobody nod noise nomination none nonetheless nor normal north nose notable note nothing notice notion novel now nuclear number numerous nurse nut obey object obligation obscure observation observe obtain obvious occasion occupation occupy occur ocean odd offence offer officer official often oil old olympic on once one onion online only onto open operate opinion opponent opportunity oppose option or orange order ordinary organ organic organization origin other otherwise ought ounce our outcome outer output outside oven over overall overcome owe own owner pace pack package page pain paint pair palace palm panel panic pant paper parade parent park parking part participant participate particular partly partner party pass passage passenger passion past patch path patient pattern pause pay peace peak peanut peer penalty pension people pepper perceive percentage perception perfect perform perhaps period permanent permit person personal perspective persuade pet phase phenomenon philosophy phone photo phrase physical piano pick picture pie piece pig pile pilot pin pink pipe pitch place plain plan plane planet plant plastic plate platform play please pleasure plenty plot plus pocket poem poet poetry point pole police policy political poll pollution pool poor pop popular population port portion pose position positive possess possibility post pot potato potential pound pour poverty powder power practical praise predict prefer pregnancy premise preparation presence present president press pressure pretend prevent previous price pride priest primarily prime principal principle print prior prison privacy private prize probably problem procedure proceed process produce profession professor profile profit program progress project promise prompt proof proper property proposal prospect protect proud prove provide psychology public publication publish pull punishment purchase pure purpose pursue push put qualify quality quarter queen question quick quiet quit quite quote race radical radio rail rain raise range rank rapid rare rate rather ratio raw reach react read ready real realm rear reason recall receive recent recipe recognition recognize recommend record recover red reduce refer reflect reform refrigerator refuse regard region register regular regulate reinforce reject relate relation relative relax release relevant relief rely remain remark remember remind remote remove render rent repair repeat replace reply report represent republic request require rescue research resemble reservation resident resist resolution resort resource respect respond response responsibility rest restaurant restore restrict result resume retain retire return reveal revenue review reward rhythm rice rich rid ride right rigid ring riot rise risk rival river road roast robot rock rocket role roll roof room root rope rough round route routine row rub rude rule rum run rural rush sad safe sail salad salary sale salt same sample sanction sand satisfaction sauce save say scale scan scared scenario scene schedule scheme scholar school science scope score scratch screen script sea search season seat second secret section sector secure see seed seek seem segment seize select self sell senator send senior sense sensitive sentence separate sequence series serious serve session set setting settle seven several severe sex shade shake shall shame shape share sharp sheet shelf shell shelter shift shine ship shirt shock shoe shoot shop shore short shot should shoulder shout show shower shut sick side sigh sight sign signal significance significant silence silent silk silly silver similar simple simply sin since sing single sink sir sister site situation six size ski skill skin skirt sky slave sleep slice slide slight slim slip slope slow small smart smell smile smoke smooth snake snap snow so soap soccer social society sock sodium soft software soil solar soldier solid solution solve some son song soon sophisticated sorry sort soul sound soup source south space spare speak special species specific speech speed spell spend sphere spill spin spirit split spokesman sport spot spread spring square squeeze stability stable staff stage stair stake stand standard star stare start state statement station status stay steady steal steel steep stem step stick still stir stock stomach stone stop storage store storm story straight strange strategy stream street strength strengthen stress stretch strict strike string strip stroke strong structure student studio study stuff style subject submit substance succeed such sudden suffer sugar suggest suicide suit suitable sum summary summer super supply support suppose supreme sure surface surgery surprise surround survey survive suspect sustain swear sweep sweet swim swing switch symbol symptom system table tackle tail take tale talent talk tall tank tap tape target task taste tax tea teach team tear technical technique technology teen telephone telescope tell temperature temporary tend tendency tennis tension tent term terrible territory terror test text than thank that theater their theme theory therapy therefore thick thin thing think third thorough though thought thousand threat three throat through throw thus ticket tide tie tight till timber time tin tiny tip tire title tobacco today toe together tomato tomorrow ton tone tongue tonight too tool tooth top topic toss total touch tough tour toward tower town toy trace track trade tradition traffic trail train transfer transform translate transport travel treat treaty tree trend trial tribe trick trigger trip troop trouble truck true truly trunk trust truth try tube tune tunnel turkey turn tutor twelve twenty twice twin two type typical ugly ultimate unable uncertain uncle under undergo uniform union unique unit united universe university unknown unless unlike unlikely until unusual up upon upper upset urban urge us use used useful user usual utility vacation valley valuable value van various vary vast vegetable vehicle vendor venture version versus very vessel veteran via victim victory video view village violate violence violent virtually virus visible vision visit visual vital voice volume volunteer vote voter vs wage wait wake walk wall wander want war warm warn wash waste watch water wave weak wealth weapon wear weather weave wedding weekend weekly weigh welcome welfare well west wet whale what whatever wheel when whereas whether which while whisper white who whole whom whose why wide wife wild will win wind window wine wing winner winter wipe wire wisdom wise wish with withdraw within without witness wolf woman wonder wood wooden word work worker world worried worry worth would wound wrap wrist write wrong yard yeah year yell yellow yes yesterday yet yield you young your youth zone zoo').split(' ').map((en, i) => [en, i]));
  function freqSort(words) {
    return words.slice().sort((a, b) => {
      const ra = FREQ_RANK.has(a.en) ? FREQ_RANK.get(a.en) : 1e9;
      const rb = FREQ_RANK.has(b.en) ? FREQ_RANK.get(b.en) : 1e9;
      return ra !== rb ? ra - rb : a.en.localeCompare(b.en);
    });
  }
  // v66 新词门控：due≤25 且今日正确率≥75%（样本≥20）才放新词 5/天，否则冻结 0。
  function newWordsToday() {
    const dueN = db.words.filter(isDueReview).length;
    const t = (db.stats && db.stats.days && db.stats.days[todayKey()]) || { total: 0, correct: 0 };
    const accOk = t.total < 20 || (t.correct / Math.max(1, t.total)) >= 0.75;
    return (dueN <= 25 && accOk) ? 5 : 0;
  }
  function isHardWord(w) {
    const s = srsOf(w);
    return s.wrong >= 5 || (db.resetQueue || []).some((x) => x.en === w.en);
  }

  // 音节切分（启发式：按元音组切，尽量把辅音归给后一个音节）。
  // 只做学习提示用，不保证音韵学精确。
  function syllableSplit(en) {
    const s = String(en || '').toLowerCase();
    if (s.length <= 3) return s;
    const V = 'aeiouy';
    const isV = (c) => V.indexOf(c) >= 0;
    const parts = [];
    let start = 0;
    for (let i = 1; i < s.length; i++) {
      if (isV(s[i]) && !isV(s[i - 1])) {
        // 在前一个元音组结束处切：辅音串留给后音节（只留一个辅音给前音节作收尾）
        let cut = i - 1;
        if (i - 2 > start && !isV(s[i - 2])) cut = i - 1;
        if (cut > start && i - cut >= 1) {
          parts.push(s.slice(start, cut + 1));
          start = cut + 1;
        }
      }
    }
    if (start < s.length) parts.push(s.slice(start));
    return parts.filter(Boolean).join('-') || s;
  }

  // 易混隔离：贪心过滤——同一组里只留第一个出现的词，其余的踢出本批/当天。
  // 返回 { kept, dropped }；dropped 的词改天再编（不在同一天首编）。
  function isolateConfusables(list) {
    const used = new Set();
    const kept = [];
    const dropped = [];
    for (const w of list) {
      const gi = CONFUSABLE_MAP.get(w.en);
      if (gi == null || !used.has(gi)) {
        kept.push(w);
        if (gi != null) used.add(gi);
      } else dropped.push(w);
    }
    return { kept: kept, dropped: dropped };
  }

  // v56：6 关 ladder（原 7 关）。第 4 关拼写仅 P 级；第 5 关终检认读仅 R 级；
  // 第 6 关造句仅 P 级。stageApplies(stage, tier) 判断某关是否适用于某级。
  var V56_STAGE_COUNT = 6;
  function stageApplies(stage, tier) {
    if (stage === 4 || stage === 6) return tier === 'P';
    if (stage === 5) return tier === 'R';
    return true;
  }
  // 某词在某关是否算已过（不适用的关直接算过）。
  function stageDoneFor(w, stage, cleared) {
    if (!stageApplies(stage, tierOf(w))) return true;
    return !!(cleared[stage] && cleared[stage].has(w.en));
  }
  // 某词是否打完本批（R 级过第 5 关，P 级过第 6 关）。
  function wordBatchDone(w, cleared) {
    return tierOf(w) === 'P' ? stageDoneFor(w, 6, cleared) : stageDoneFor(w, 5, cleared);
  }

  // 重置队列条目 { en, anchor, addedAt, reason, tries, lastAnchorAt }
  function cleanResetQueue(raw) {
    if (!Array.isArray(raw)) return [];
    const seen = new Set();
    const out = [];
    for (const it of raw) {
      if (!it || typeof it.en !== 'string' || seen.has(it.en)) continue;
      seen.add(it.en);
      out.push({
        en: it.en,
        anchor: typeof it.anchor === 'string' ? it.anchor.slice(0, 200) : '',
        addedAt: +it.addedAt || 0,
        reason: typeof it.reason === 'string' ? it.reason.slice(0, 40) : '',
        tries: Math.max(0, Math.min(9, Math.floor(+it.tries || 0))),
        lastAnchorAt: +it.lastAnchorAt || +it.addedAt || 0,
        // v69：锚点三字段 + 回测排期（旧数据缺失 = 未建/未测，anchor_created 回填）
        anchor_created: +it.anchor_created || +it.lastAnchorAt || +it.addedAt || 0,
        anchor_tested: +it.anchor_tested || 0,
        anchor_passed: +it.anchor_passed || 0,
        // v69 不变量：已通过 ⇒ 排期必为 0（关闭），不许残留旧排期。
        anchor_test_due: +it.anchor_passed ? 0 : (+it.anchor_test_due || 0),
        anchor_fails: Math.max(0, Math.min(9, Math.floor(+it.anchor_fails || 0))),
      });
    }
    return out.slice(0, 100);
  }
  function resetQueueFind(en) {
    const q = db.resetQueue || [];
    for (let i = 0; i < q.length; i++) if (q[i].en === en) return i;
    return -1;
  }
  function addToResetQueue(w, reason) {
    if (!w || !w.en) return false;
    if (!Array.isArray(db.resetQueue)) db.resetQueue = [];
    const i = resetQueueFind(w.en);
    const now = Date.now();
    if (i >= 0) {
      db.resetQueue[i].reason = reason || db.resetQueue[i].reason || 'retry';
      return false;
    }
    db.resetQueue.push({
      en: w.en,
      anchor: anchorFor(w),
      addedAt: now,
      reason: reason || 'retry',
      tries: 0,
      lastAnchorAt: now,
      anchor_created: now,
      anchor_tested: 0,
      anchor_passed: 0,
      anchor_test_due: 0,
      anchor_fails: 0,
    });
    save();
    syncProgressNow();
    return true;
  }
  function removeFromResetQueue(en) {
    if (!Array.isArray(db.resetQueue)) return;
    const i = resetQueueFind(en);
    if (i >= 0) {
      db.resetQueue.splice(i, 1);
      save();
      syncProgressNow();
    }
  }
  // 今天已处理的重置词数（按 addedAt 所在的本地日期 + 已完成数估算）；
  // 实际节流用 resetQueueDueToday()：每天最多 5 个进入学习。
  function resetQueueDueToday() {
    const q = db.resetQueue || [];
    const today = todayKey();
    return q.filter((it) => {
      if (!it) return false;
      const w = getWord(it.en);
      if (!w) return false;
      // 已掌握（stage>=2）或今天已清过的不再排
      if (w.srs.stage >= 2) return false;
      return true;
    }).slice(0, 5);
  }

  /* ------------------------------------------------------------------ *
   * v69：锚点回测（2026-12-14 三家 AI 会诊定型）
   *   · 锚点三字段 anchor_created/tested/passed + anchor_test_due 排期，
   *     挂在重置队列条目上（锚点本来就住在这里）。
   *   · 保存锚点 ⇒ 自动生成 3 天后回测任务；回测 = 无提示看英说中，
   *     锚点全程隐藏，翻开核对后才许看；有易混词时必须与易混词并排
   *     无提示都答对才算 passed（编码隔离、验收并排）。
   *   · 没过 ⇒ 1/3/7 天回炉；过了 ⇒ 关闭（anchor_test_due 清零）。
   *   · 每日审计「有锚点无回测日」必须为 0：ensureAnchorSchedule()
   *     在加载时自愈补排期，审计数字在重置队列面板与统计页展示。
   * ------------------------------------------------------------------ */
  const ANCHOR_TEST_GAP_MS = 3 * DAY;
  const ANCHOR_RETRY_DAYS = [1, 3, 7];
  function anchorHas(it) {
    return !!(it && (String(it.anchor || '').trim() || +it.anchor_created > 0));
  }
  function ensureAnchorSchedule() {
    if (!Array.isArray(db.resetQueue)) return 0;
    let fixed = 0;
    const now = Date.now();
    db.resetQueue.forEach((it) => {
      if (!anchorHas(it)) return;
      if (!+it.anchor_created) { it.anchor_created = +it.lastAnchorAt || +it.addedAt || now; fixed++; }
      if (!+it.anchor_passed && !+it.anchor_test_due) {
        it.anchor_test_due = Math.max(+it.anchor_created + ANCHOR_TEST_GAP_MS, now + DAY);
        fixed++;
      }
    });
    if (fixed) {
      save();
      // 延迟同步，避免 pullProgress → ensure → sync → pull 同步递归。
      setTimeout(() => { try { syncProgressNow(); } catch (e) {} }, 0);
    }
    return fixed;
  }
  function anchorTestsDue() {
    const now = Date.now();
    return (db.resetQueue || [])
      .filter((it) => anchorHas(it) && !+it.anchor_passed && +it.anchor_test_due > 0 && +it.anchor_test_due <= now && getWord(it.en))
      .sort((a, b) => (+a.anchor_test_due || 0) - (+b.anchor_test_due || 0));
  }
  function anchorAudit() {
    const q = (db.resetQueue || []).filter(anchorHas);
    const now = Date.now();
    return {
      anchored: q.length,
      untested: q.filter((it) => !+it.anchor_tested && !+it.anchor_passed).length,
      unpassed: q.filter((it) => !+it.anchor_passed).length,
      unscheduled: q.filter((it) => !+it.anchor_passed && !+it.anchor_test_due).length,
      dueToday: q.filter((it) => !+it.anchor_passed && +it.anchor_test_due > 0 && +it.anchor_test_due <= now).length,
    };
  }
  // 编码第 4 步保存三段链锚点时调用：新锚点（文本变了）重置三字段并
  // 排 +3 天回测；同一锚点重复保存只刷新排期（未通过时）。
  function upsertAnchorFromEncode(w, anchorText) {
    if (!w || !w.en || !anchorText) return;
    if (!Array.isArray(db.resetQueue)) db.resetQueue = [];
    const now = Date.now();
    const i = resetQueueFind(w.en);
    if (i < 0) {
      db.resetQueue.push({
        en: w.en,
        anchor: String(anchorText).slice(0, 200),
        addedAt: now,
        reason: 'anchor',
        tries: 0,
        lastAnchorAt: now,
        anchor_created: now,
        anchor_tested: 0,
        anchor_passed: 0,
        anchor_test_due: now + ANCHOR_TEST_GAP_MS,
        anchor_fails: 0,
      });
    } else {
      const it = db.resetQueue[i];
      const changed = String(it.anchor || '') !== String(anchorText);
      it.anchor = String(anchorText).slice(0, 200);
      it.lastAnchorAt = now;
      if (changed) {
        it.anchor_created = now;
        it.anchor_tested = 0;
        it.anchor_passed = 0;
        it.anchor_fails = 0;
        it.anchor_test_due = now + ANCHOR_TEST_GAP_MS;
      } else if (!+it.anchor_passed && !+it.anchor_test_due) {
        it.anchor_test_due = now + ANCHOR_TEST_GAP_MS;
      }
    }
    save();
    syncProgressNow();
  }
  // 回测结果落账：过 ⇒ passed + 关闭排期；不过 ⇒ 按 1/3/7 回炉。
  function recordAnchorTest(en, passed) {
    const i = resetQueueFind(en);
    if (i < 0) return;
    const it = db.resetQueue[i];
    const now = Date.now();
    it.anchor_tested = now;
    if (passed) {
      it.anchor_passed = now;
      it.anchor_test_due = 0;
      it.anchor_fails = 0;
    } else {
      const fails = Math.min(9, (+it.anchor_fails || 0) + 1);
      it.anchor_fails = fails;
      it.anchor_test_due = now + ANCHOR_RETRY_DAYS[Math.min(fails - 1, ANCHOR_RETRY_DAYS.length - 1)] * DAY;
    }
    save();
    syncProgressNow();
  }
  function confusablePartner(w) {
    if (!w || typeof CONFUSABLE_MAP === 'undefined') return null;
    const gi = CONFUSABLE_MAP.get(w.en);
    if (gi == null) return null;
    return db.words.find((x) => x.en !== w.en && CONFUSABLE_MAP.get(x.en) === gi) || null;
  }

  // v56 迁移（只跑一次，db.v56Migrated 标记）：
  //  1) 现有已学词保留 stage/due/全部累计数，只派生 tier（不 wipe）；
  //  2) stage 0-1 的卡住词（seen>0 且 stage<=1）移入重置队列（带锚点），
  //     迁移时按部署当时的线上集合动态算——不硬编码词表；
  //  3) 旧版 7 关批次进度清空（关卡结构变了，旧 cleared 无法映射），
  //     只保留 batchEns 名单，词本身的 SRS 不动。
  function migrateV56() {
    if (db.v56Migrated) return { ran: false };
    const stuck = db.words.filter((w) => w.srs.seen > 0 && w.srs.stage <= 1);
    let added = 0;
    stuck.forEach((w) => { if (addToResetQueueSilent(w, 'stuck')) added++; });
    if (db.batchProg) {
      db.batchProg.cleared = {};
      db.batchProg.streaks = {};
      db.batchProg.score = { right: 0, wrong: 0, fuzzy: 0 }; // v64
      db.batchProg.updatedAt = Date.now();
    }
    db.v56Migrated = true;
    db.encDay = '';
    db.encEns = [];
    save();
    return { ran: true, stuck: stuck.length, added: added };
  }
  function addToResetQueueSilent(w, reason) {
    if (!w || !w.en) return false;
    if (!Array.isArray(db.resetQueue)) db.resetQueue = [];
    if (resetQueueFind(w.en) >= 0) return false;
    const now = Date.now();
    db.resetQueue.push({
      en: w.en,
      anchor: anchorFor(w),
      addedAt: now,
      reason: reason || 'stuck',
      tries: 0,
      lastAnchorAt: now,
      anchor_created: now,
      anchor_tested: 0,
      anchor_passed: 0,
      anchor_test_due: 0,
      anchor_fails: 0,
    });
    return true;
  }


  /* ------------------------------------------------------------------ *
   * 2. 存档
   * ------------------------------------------------------------------ */
  const STORE = 'wordspace.v4';
  // 正式版（2026-12-05 由改版预览推广）：存档键 wordspace.v4，进度走正式
  //   /api/study/* 同步接口；DEMO 恒 false，演示版只读种子 / reset 逻辑永不触发。
  const DEMO = false;

  const blankSrs = () => ({ stage: 0, due: 0, wrong: 0, seen: 0, right: 0, streak: 0, last: 0 });

  // 例句：只接受 [英文, 中文] 成对字符串，最多 2 条（SEED / 旧存档都可能带）
  function cleanSentences(v) {
    if (!Array.isArray(v)) return [];
    return v.filter((p) => Array.isArray(p) && typeof p[0] === 'string' && typeof p[1] === 'string' && p[0].trim() && p[1].trim())
      .slice(0, 2).map((p) => [p[0].trim(), p[1].trim()]);
  }

  function mkWord(en, zh, phonetic, sentences, hook, level) {
    const w = { id: uid(), en: String(en).trim(), zh: String(zh || '待补充释义').trim(), phonetic: phonetic || '', srs: blankSrs(), level: level || '四级' };
    const cs = cleanSentences(sentences);
    if (cs.length) w.sentences = cs;
    if (typeof hook === 'string' && hook.trim()) w.hook = hook.trim();
    return w;
  }

  function defaultDb() {
    return {
      words: SEED.map((w) => mkWord(w[0], w[1], w[2], w[3], w[4], '四级')),
      stats: { total: 0, correct: 0, minutes: 0, days: {}, days30: {}, newByDay: {} },
      meta: { streak: 0, lastDay: '', best: 0, created: todayKey() },
      settings: { mode: 'spell', dir: 'en2zh', size: 20, fx: true, tts: 'onStart', voice: true, ttsReps: 1 },
      today: { date: '', ids: [] },
      deferred: [],
      pendingSync: [],
      outbox: [],
      dayLog: [],
      ladderDay: '',
      batchDay: '',
      batchEns: [],
      batchProg: null,
      resetQueue: [],
      rOnly: [],
      v56Migrated: false,
      encDay: '',
      encEns: [],
      legacyFlushed: false,
      deletedSeeds: []
    };
  }

  // v30：批次关卡进度快照 { ens, cleared: {1:[en..],..,7:[en..]}, updatedAt }
  // 只存「当前批」每一关已过关的词名单，让批次进度跨天保留
  // （dayLog 仍按 04:00 滚动；词条 SRS 结构与 stats 都不经过这里）。
  // v34：快照加 streaks: {stage:{en:连对数}}——未过关词的连对进度也跨会话保留，
  // 结构与 cleared 并列、走同一条同步通道（cleanBatchProg 统一清洗）。
  function cleanBatchProg(raw) {
    if (!raw || typeof raw !== 'object' || !Array.isArray(raw.ens)) return null;
    const ens = raw.ens.filter((x) => typeof x === 'string').slice(0, 100);
    if (!ens.length) return null;
    const inBatch = new Set(ens);
    const cleared = {};
    const rc = raw.cleared && typeof raw.cleared === 'object' ? raw.cleared : {};
    for (let k = 1; k <= 7; k++) {
      const arr = Array.isArray(rc[k]) ? rc[k].filter((x) => typeof x === 'string' && inBatch.has(x)) : [];
      cleared[k] = Array.from(new Set(arr)).slice(0, 100);
    }
    const streaks = {};
    const rs = raw.streaks && typeof raw.streaks === 'object' ? raw.streaks : {};
    for (let k = 1; k <= 7; k++) {
      const per = rs[k] && typeof rs[k] === 'object' ? rs[k] : {};
      const cleanPer = {};
      Object.keys(per).forEach((en) => {
        const n = Math.floor(+per[en] || 0);
        if (inBatch.has(en) && n >= 1) cleanPer[en] = Math.min(9, n);
      });
      if (Object.keys(cleanPer).length) streaks[k] = cleanPer;
    }
    // v64：本组答对/答错累计随批次快照保存，刷新/重进恢复（旧数据无此字段=0）。
    const rsc = raw.score && typeof raw.score === 'object' ? raw.score : {};
    const score = { right: Math.max(0, Math.min(10000, Math.floor(+rsc.right || 0))),
      fuzzy: Math.max(0, Math.min(10000, Math.floor(+rsc.fuzzy || 0))),
      wrong: Math.max(0, Math.min(10000, Math.floor(+rsc.wrong || 0))) };
    return { ens: ens, cleared: cleared, streaks: streaks, score: score, updatedAt: +raw.updatedAt || 0 };
  }

  // v54：批次进度合并——同一批词按「进度」取并集，不再纯比时间戳。
  // 背景（2026-12-09 用户实测）：手机一批打到第 6 关，电脑本地另一份
  // 落后批次因每答一题就刷新 updatedAt，时间戳更新、反把手机那份挡回，
  // 之后电脑再上传又把服务器上的手机进度覆盖掉。修法：
  //  - 同一批（ens 名单相同，与顺序无关）：逐关取 cleared 并集，
  //    streaks 逐词取最大值，updatedAt 取两者较大值；
  //  - 不是同一批：沿用旧口径，时间戳新的那份胜出；
  //  - 任一方为空：返回另一方。合并是纯加法，永不丢已过关卡。
  function sameBatchEns(a, b) {
    if (!a || !b || a.length !== b.length) return false;
    const s = new Set(a);
    if (s.size !== a.length) return false;
    for (let i = 0; i < b.length; i++) if (!s.has(b[i])) return false;
    return true;
  }
  function mergeBatchProg(local, server) {
    if (!local) return server;
    if (!server) return local;
    if (!sameBatchEns(local.ens, server.ens)) {
      return (server.updatedAt || 0) > (local.updatedAt || 0) ? server : local;
    }
    const cleared = {};
    const streaks = {};
    for (let k = 1; k <= 7; k++) {
      const seen = new Set();
      const arr = [];
      [local.cleared[k] || [], server.cleared[k] || []].forEach((list) => {
        list.forEach((en) => { if (!seen.has(en)) { seen.add(en); arr.push(en); } });
      });
      cleared[k] = arr;
      const per = {};
      [local.streaks[k] || {}, server.streaks[k] || {}].forEach((m) => {
        Object.keys(m).forEach((en) => { per[en] = Math.max(per[en] || 0, +m[en] || 0); });
      });
      if (Object.keys(per).length) streaks[k] = per;
    }
    // v64：本组对错累计同批合并取最大值——刷新恢复不丢、两端合并也不重复加。
    const score = { right: Math.max((local.score || {}).right || 0, (server.score || {}).right || 0),
      fuzzy: Math.max((local.score || {}).fuzzy || 0, (server.score || {}).fuzzy || 0),
      wrong: Math.max((local.score || {}).wrong || 0, (server.score || {}).wrong || 0) };
    return { ens: local.ens.slice(), cleared: cleared, streaks: streaks, score: score,
      updatedAt: Math.max(local.updatedAt || 0, server.updatedAt || 0) };
  }
  // v54：并集回传一次性标志——pull 合并出的并集若比服务器那份更全，
  // 回传一次让服务器也收敛到并集；置位后本页生命周期内不再重复触发，
  // 杜绝 pull→sync→pull 循环（syncProgressNow 内部本身也会 pullProgress）。
  let batchUnionSyncBackFired = false;
  function clearedTotal(bp) {
    if (!bp || !bp.cleared) return 0;
    let n = 0;
    for (let k = 1; k <= 7; k++) n += (bp.cleared[k] || []).length;
    return n;
  }
  // v54：streaks 的规范化比较（键顺序打平，只比内容），供 pullProgress
  // 判断合并后是否有变化，避免键顺序不同导致无意义的重复落盘。
  function canonStreaks(st) {
    const out = {};
    for (let k = 1; k <= 7; k++) {
      const per = (st || {})[k] || {};
      const o = {};
      Object.keys(per).sort().forEach((en) => { o[en] = per[en]; });
      if (Object.keys(o).length) out[k] = o;
    }
    return JSON.stringify(out);
  }

  function normalize(raw) {
    const d = defaultDb();
    if (!raw || typeof raw !== 'object') return d;

    if (Array.isArray(raw.words)) {
      d.words = raw.words
        .filter((w) => w && typeof w.en === 'string' && w.en.trim())
        .map((w) => {
          const s = Object.assign(blankSrs(), w.srs || {});
          const nw = {
            id: w.id || uid(),
            en: String(w.en).trim(),
            zh: String(w.zh || '待补充释义').trim(),
            phonetic: String(w.phonetic || ''),
            srs: {
              stage: clamp(+s.stage || 0, 0, 6),
              due: +s.due || 0,
              wrong: +s.wrong || 0,
              seen: +s.seen || 0,
              right: +s.right || 0,
              streak: +s.streak || 0,
              last: +s.last || 0
            }
          };
          const cs = cleanSentences(w.sentences);
          if (cs.length) nw.sentences = cs;
          if (typeof w.hook === 'string' && w.hook.trim()) nw.hook = w.hook.trim();
          if (typeof w.level === 'string' && w.level) nw.level = w.level;
          return nw;
        });
    }

    if (raw.stats && typeof raw.stats === 'object') {
      d.stats.total = +raw.stats.total || 0;
      d.stats.correct = +raw.stats.correct || 0;
      d.stats.minutes = +raw.stats.minutes || 0;
      d.stats.days = raw.stats.days && typeof raw.stats.days === 'object' ? raw.stats.days : {};
      d.stats.newByDay = raw.stats.newByDay && typeof raw.stats.newByDay === 'object' ? raw.stats.newByDay : {};
    }
    if (raw.meta && typeof raw.meta === 'object') {
      d.meta.streak = +raw.meta.streak || 0;
      d.meta.lastDay = raw.meta.lastDay || '';
      d.meta.best = +raw.meta.best || 0;
    }
    if (raw.settings && typeof raw.settings === 'object') {
      Object.assign(d.settings, raw.settings);
    }
    if (raw.today && typeof raw.today === 'object' && Array.isArray(raw.today.ids)) {
      d.today = { date: String(raw.today.date || ''), ids: raw.today.ids.filter((x) => typeof x === 'string').slice(0, 500) };
    }
    if (Array.isArray(raw.deferred)) {
      d.deferred = raw.deferred.filter((b) => b && Array.isArray(b.ids)).slice(0, 20);
    }
    if (Array.isArray(raw.pendingSync)) {
      d.pendingSync = raw.pendingSync.slice(0, 30);
    }
    if (Array.isArray(raw.outbox)) {
      d.outbox = raw.outbox.filter((r) => r && typeof r.en === 'string' && +r.ts > 0).slice(-1000);
    }
    if (Array.isArray(raw.dayLog)) {
      d.dayLog = raw.dayLog.filter((r) => r && typeof r.en === 'string' && +r.ts > 0).slice(-2000);
    }
    if (typeof raw.ladderDay === 'string') d.ladderDay = raw.ladderDay;
    if (typeof raw.batchDay === 'string') d.batchDay = raw.batchDay;
    if (Array.isArray(raw.batchEns)) d.batchEns = raw.batchEns.filter((x) => typeof x === 'string').slice(0, 100);
    d.batchProg = cleanBatchProg(raw.batchProg);
    d.resetQueue = cleanResetQueue(raw.resetQueue);
    if (Array.isArray(raw.rOnly)) d.rOnly = raw.rOnly.filter((x) => typeof x === 'string').slice(0, 100);
    if (raw.v56Migrated) d.v56Migrated = true;
    if (typeof raw.encDay === 'string') d.encDay = raw.encDay;
    if (Array.isArray(raw.encEns)) d.encEns = raw.encEns.filter((x) => typeof x === 'string').slice(0, 100);
    if (raw.legacyFlushed) d.legacyFlushed = true;
    if (Array.isArray(raw.deletedSeeds)) {
      d.deletedSeeds = Array.from(new Set(raw.deletedSeeds
        .filter((x) => typeof x === 'string')
        .map((x) => x.trim().toLowerCase())
        .filter(Boolean)));
    }
    return d;
  }

  function readStore() {
    // v3 → v2 → v1 依次尝试，尽量不让用户进度丢失
    const keys = [STORE, 'wordspace.v2', 'wordspace'];
    for (const k of keys) {
      try {
        const raw = localStorage.getItem(k);
        if (raw) return normalize(JSON.parse(raw));
      } catch (e) { /* 损坏的存档：跳过 */ }
    }
    return defaultDb();
  }

  let db = readStore();
  // 2026-10-22 phone-d: merge new seed words (keep progress)
  // 2026-11-13: also backfill example sentences into words already stored
  // (without this, existing users would never see sentences: mergeSeed only
  // adds *missing* words, and all 3852 are already in their localStorage)
  (function mergeSeed() {
    try {
      const byKey = new Map(db.words.map((w) => [String(w.en || '').toLowerCase().trim(), w]));
      const deleted = new Set(db.deletedSeeds || []);
      let added = 0, updated = 0;
      SEED.forEach((w) => {
        const k = String(w[0]).toLowerCase().trim();
        const ex = byKey.get(k);
        if (!ex && !deleted.has(k)) { const nw = mkWord(w[0], w[1], w[2], w[3], w[4]); db.words.push(nw); byKey.set(k, nw); added++; }
        else if (ex) {
          if (w[2] && !ex.phonetic) { ex.phonetic = String(w[2]); updated++; }
          if (w[3] && !ex.sentences) { ex.sentences = cleanSentences(w[3]); if (ex.sentences.length) updated++; }
          if (typeof w[4] === 'string' && w[4].trim() && !ex.hook) { ex.hook = w[4].trim(); updated++; }
        }
      });
      if (added || updated) { try { localStorage.setItem(STORE, JSON.stringify(db)); } catch (e) {} }
    } catch (e) {}
  })();

  /* ------------------------------------------------------------------ *
   * 词表分级（可插拔词表包）：内置词表为「四级」；其余分级由服务端
   * 词表包提供（GET /api/study/packs，导入方式见仓库 packs/README.md）。
   * 新词只从已启用的分级里出；已学词的到期复习不受分级开关影响
   * （学过的词永远能复习）。启用状态存 localStorage(wordsLevelsV1)。
   * ------------------------------------------------------------------ */
  const LEVELS_KEY = 'wordsLevelsV1';
  const LEVEL_ORDER = ['小学', '初中', '高中', '四级', '六级', '考研', '专业'];
  function levelOf(w) { return (w && w.level) || '四级'; }
  function disabledLevels() {
    try { const d = JSON.parse(localStorage.getItem(LEVELS_KEY) || '{}'); return Array.isArray(d.disabled) ? d.disabled : []; }
    catch (e) { return []; }
  }
  function levelOk(w) { return disabledLevels().indexOf(levelOf(w)) < 0; }
  function setLevelEnabled(level, on) {
    const dis = new Set(disabledLevels());
    if (on) dis.delete(level); else dis.add(level);
    try { localStorage.setItem(LEVELS_KEY, JSON.stringify({ disabled: Array.from(dis) })); } catch (e) {}
  }
  function levelsPresent() {
    const counts = {};
    db.words.forEach((w) => { const lv = levelOf(w); counts[lv] = (counts[lv] || 0) + 1; });
    return counts;
  }
  function renderLevelFilter() {
    const box = document.getElementById('level-filter');
    if (!box) return;
    const counts = levelsPresent();
    const levels = Object.keys(counts).sort((a, b) => LEVEL_ORDER.indexOf(a) - LEVEL_ORDER.indexOf(b));
    if (!levels.length) { box.innerHTML = ''; return; }
    const dis = new Set(disabledLevels());
    box.innerHTML = '<span class="daily-size-label">词表分级（新词范围）</span>' + levels.map((lv) =>
      '<label class="level-chip"><input type="checkbox" data-level="' + lv + '"' + (dis.has(lv) ? '' : ' checked') + '> ' + lv + ' · ' + counts[lv] + ' 词</label>'
    ).join('');
    box.querySelectorAll('input[data-level]').forEach((inp) => {
      inp.addEventListener('change', () => {
        setLevelEnabled(inp.getAttribute('data-level'), inp.checked);
        toast('新词范围已更新：只从已勾选分级出新词（已学词复习不受影响）');
      });
    });
  }
  // 拉取服务端词表包并合并进词库（与 mergeSeed 同逻辑：只补缺词，不动进度）
  (function mergePacks() {
    try {
      fetch('/api/study/packs', { credentials: 'same-origin' })
        .then((r) => (r.ok ? r.json() : null))
        .then((j) => {
          if (!j || !Array.isArray(j.packs)) return null;
          const files = j.packs.filter((p) => p && !p.builtin && p.id);
          return Promise.all(files.map((p) => fetch('/api/study/packs/' + encodeURIComponent(p.id), { credentials: 'same-origin' })
            .then((r) => (r.ok ? r.json() : null)).catch(() => null)));
        })
        .then((packs) => {
          if (!packs) { renderLevelFilter(); return; }
          const byKey = new Map(db.words.map((w) => [String(w.en || '').toLowerCase().trim(), w]));
          const deleted = new Set(db.deletedSeeds || []);
          let added = 0;
          packs.forEach((p) => {
            if (!p || !Array.isArray(p.words)) return;
            p.words.forEach((w) => {
              const k = String(w.en || '').toLowerCase().trim();
              if (!k || byKey.has(k) || deleted.has(k)) return;
              const nw = mkWord(w.en, w.zh, w.phonetic, w.sentences, w.hook, p.level);
              db.words.push(nw); byKey.set(k, nw); added++;
            });
          });
          if (added) save();
          renderLevelFilter();
        })
        .catch(() => { renderLevelFilter(); });
    } catch (e) { renderLevelFilter(); }
  })();
  // ★ v24：老存档默认模式若是 choice，迁移为 spell（选择只热身不过关）
  if (db.settings && db.settings.mode === 'choice') db.settings.mode = 'spell';
  // ★ v56：两级标准迁移（只跑一次）：卡住词进重置队列、旧 7 关进度清空重打、SRS 不动。
  try { if (!db.v56Migrated) migrateV56(); } catch (e) {}


  let saveTimer = 0;
  function save() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      try {
        localStorage.setItem(STORE, JSON.stringify(db));
      } catch (e) {
        toast('存档失败：浏览器存储空间不足或已禁用本地存储');
      }
    }, 180);
  }

  /* ------------------------------------------------------------------ *
   * 3. 间隔重复
   * ------------------------------------------------------------------ */
  const INTERVALS = [1, 2, 4, 7, 15, 30, 60];
  const MASTER_STAGE = 4;

  const srsOf = (w) => (w.srs || (w.srs = blankSrs()));
  const isNew = (w) => srsOf(w).seen === 0;
  // 只看「学过且到期」的词；新词 due 也是 0，不能混进待复习
  const isDueReview = (w) => srsOf(w).seen > 0 && srsOf(w).due <= Date.now();
  const isMastered = (w) => srsOf(w).stage >= MASTER_STAGE;

  function todayIds() {
    const k = todayKey();
    if (!db.today || db.today.date !== k) return [];
    return (db.today.ids || []).filter((id) => byId(id));
  }
  function markToday(id) {
    const k = todayKey();
    if (!db.today || db.today.date !== k) db.today = { date: k, ids: [] };
    if (!db.today.ids.includes(id)) { db.today.ids.push(id); save(); }
  }
  const masteryPct = (w) => Math.round((srsOf(w).stage / INTERVALS.length) * 100);

  function bumpStreak() {
    const t = todayKey();
    if (db.meta.lastDay === t) return;
    const yesterday = dayKey(new Date(Date.now() - DAY));
    if (db.meta.lastDay === yesterday) db.meta.streak = (db.meta.streak || 0) + 1;
    else db.meta.streak = 1;          // 断签或首次学习，重新计数
    db.meta.lastDay = t;
    db.meta.best = Math.max(db.meta.best || 0, db.meta.streak);
  }

  function recordAnswer(ok) {
    const t = todayKey();
    const d = db.stats.days[t] || (db.stats.days[t] = { total: 0, correct: 0, count: 0 });
    db.stats.total++;
    d.total++;
    d.count++;
    if (ok) { db.stats.correct++; d.correct++; }
    if (!db.meta.lastDay) { db.meta.lastDay = t; db.meta.streak = 1; db.meta.best = 1; }
    save();
  }

  function addMinutes(mins) {
    const add = Math.max(0, Math.round(mins));
    if (!add) return;
    db.stats.minutes += add;
    const t = todayKey();
    const d = db.stats.days[t] || (db.stats.days[t] = { total: 0, correct: 0, count: 0 });
    d.minutes = (d.minutes || 0) + add;
    save();
  }

  /* ------------------------------------------------------------------ *
   * 3.5 v28 逐条记录 + 闯关阶梯
   *   · 每答一题 = 一条记录：立刻写本地（dayLog 留当天、outbox 待同步），
   *     立刻 POST 到服务器；断网留在 outbox，恢复自动补传。
   *   · 闯关进度由记录推导（v56：终检关 R 级 5 关 / P 级 6 关看 adv 记录，
   *     其余关看 ok 记录）；v30 起当前批的过关名单另存快照
   *     （db.batchProg，随进度同步上服务器），与当天记录取并集——
   *     批次进度跨天保留，不再一觉醒来回第 1 关。
   *   · 一天以凌晨 04:00 为界（熔断）：跨过 04:00 后 dayLog 清空重来
   *     （只影响「当天」口径的推导）；批次名单与批次进度不再按天过期，
   *     没过终检关的词仍靠到期/新词规则进入词表；记录永不删（在服务器）。
   * ------------------------------------------------------------------ */
  // v56：6 关 ladder（原 7 关）。选择题不再是关卡（只做 1 道编码后快照，不计分）。
  // 第 4 关拼写只 P 级、第 5 关终检认读只 R 级、第 6 关造句只 P 级；
  // 不适用的关直接算过（stageApplies / stageDoneFor）。
  // 终检关（R 级第 5 关 / P 级第 6 关）过关才算学会、才推进复习日期。
  const STAGES = [
    null,
    { name: '认读 英→汉', mode: 'card', dir: 'en2zh' },
    { name: '认读 中→英', mode: 'card', dir: 'zh2en' },
    { name: '听音识义', mode: 'listen', dir: 'en2zh' },
    { name: '拼写 中→英', mode: 'spell', dir: 'zh2en' },
    { name: '终检 · 认读', mode: 'card', dir: 'en2zh' },
    { name: '终检 · 造句', mode: 'sentence', dir: 'zh2en' }
  ];
  const studyDayKey = (ts) => dayKey(new Date((ts || Date.now()) - 4 * 3600 * 1000));
  function checkLadderDay() {
    const k = studyDayKey();
    if (db.ladderDay !== k) { db.ladderDay = k; db.dayLog = []; save(); }
  }
  let flushingRecs = false;
  let answersAuthWarnedAt = 0;
  function showAdminLoginBanner() {
    if (document.getElementById('admin-login-banner')) return;
    const main = $('.content');
    if (!main) return;
    const banner = document.createElement('div');
    banner.id = 'admin-login-banner';
    banner.setAttribute('role', 'alert');
    banner.style.cssText = 'margin:0 0 18px;padding:14px 16px;border:1px solid #e5a100;background:#fff8db;color:#664d00;border-radius:14px;font-size:15px;line-height:1.6;box-shadow:0 8px 24px rgba(102,77,0,.10)';
    banner.innerHTML = '<strong>未登录管理员：</strong>后台进度不会加载，现在答题也不会保存到后台。请先<a href="/admin.html" style="color:inherit;font-weight:800;text-decoration:underline">登录管理员</a>，登录后刷新再开始背词。';
    main.insertBefore(banner, main.firstChild);
  }
  function hideAdminLoginBanner() {
    const banner = document.getElementById('admin-login-banner');
    if (banner) banner.remove();
  }
  async function checkAdminLogin() {
    if (DEMO) return;
    try {
      const r = await fetch('/api/admin/me', { credentials: 'same-origin', cache: 'no-store' });
      if (r.status === 401) showAdminLoginBanner();
      else if (r.ok) hideAdminLoginBanner();
    } catch (e) { /* 离线时不误报登录问题 */ }
  }
  async function flushOutbox() {
    if (DEMO) return; // PREVIEW：不向服务器 POST 答题记录
    if (flushingRecs) return;
    if (!db.outbox || !db.outbox.length) return;
    flushingRecs = true;
    try {
      const batch = db.outbox.slice(0, 200);
      const r = await fetch('/api/study/answers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ records: batch })
      });
      if (r.ok) {
        answersAuthWarnedAt = 0;
        hideAdminLoginBanner();
        const sent = new Set(batch.map((x) => x.id));
        db.outbox = db.outbox.filter((x) => !sent.has(x.id));
        save();
        if (db.outbox.length) setTimeout(flushOutbox, 300);
      } else if (r.status === 401) {
        showAdminLoginBanner();
        const now = Date.now();
        if (now - answersAuthWarnedAt > 5 * 60 * 1000) {
          answersAuthWarnedAt = now;
          toast('答案未保存到后台：请先登录管理员 /admin.html');
        }
      }
    } catch (e) { /* 离线：留在队列里，下次答题/启动时再试 */ }
    finally { flushingRecs = false; }
  }
  function emitRecord(w, ok, extra) {
    checkLadderDay();
    // v56 犹豫监控：从题目出现（qShownAt）到作答的毫秒数。旧客户端无此字段
    // 时 qShownAt 缺失，ms 不写（服务端聚合时按缺失处理，不报错）。
    const qMs = (sess.qShownAt && Date.now() - sess.qShownAt >= 0) ? Math.round(Date.now() - sess.qShownAt) : null;
    const rec = Object.assign({
      id: 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
      en: w.en, stage: sess.stage || 0, mode: sess.mode, dir: sess.dir,
      ok: !!ok, ts: Date.now()
    }, extra || {});
    if (qMs != null) rec.ms = qMs;
    // ★ v41：选择题的干扰项构成（易混/锚点，按展示顺序）随记录带出——
    //   renderChoice 出题时挂在 sess.pendingDk 上，只有词/关/方向全对上
    //   才附到本条记录，附后即清，绝不串到别的题。
    if (sess.pendingDk && rec.en === sess.pendingDk.en &&
        rec.stage === sess.pendingDk.stage && rec.dir === sess.pendingDk.dir) {
      rec.dk = sess.pendingDk.kinds;
      sess.pendingDk = null;
    }
    db.dayLog = db.dayLog || [];
    db.dayLog.push(rec);
    if (db.dayLog.length > 2000) db.dayLog = db.dayLog.slice(-2000);
    // v30：批次关卡进度即时落快照——dayLog 会在 04:00 滚动清空，
    // 快照不清，昨天打过的关今天打开还在。
    const bp = db.batchProg;
    if (bp && rec.stage >= 1 && rec.stage <= 7 && bp.ens.indexOf(rec.en) >= 0) {
      // v56：终检关（R 级 5 关 / P 级 6 关，旧版 7 关）看 adv，其余关看 ok。
      const passed = (rec.stage === 5 || rec.stage === 6 || rec.stage === 7) ? rec.adv : (rec.ok && rec.pass !== false); // v63：第一遍对（pass:false）不算过关，第二遍过才算
      if (passed) {
        const arr = bp.cleared[rec.stage] || (bp.cleared[rec.stage] = []);
        if (arr.indexOf(rec.en) < 0) { arr.push(rec.en); bp.updatedAt = Date.now(); }
      }
    }
    db.outbox = db.outbox || [];
    db.outbox.push(rec);
    if (db.outbox.length > 1000) db.outbox = db.outbox.slice(-1000);
    save();
    flushOutbox();
    return rec;
  }
  function ladderCleared() {
    checkLadderDay();
    const cleared = {};
    // v30：先并入批次快照（跨天保留的部分，快照名单与当前批一致才采纳），
    // 再叠加当天记录推导出的过关名单。
    const bp = db.batchProg;
    if (bp && Array.isArray(db.batchEns) && db.batchEns.length &&
        bp.ens.length === db.batchEns.length && bp.ens.every((en) => db.batchEns.indexOf(en) >= 0)) {
      for (let k = 1; k <= 7; k++) {
        (bp.cleared[k] || []).forEach((en) => { (cleared[k] || (cleared[k] = new Set())).add(en); });
      }
    }
    (db.dayLog || []).forEach((r) => {
      if (!r.stage) return;
      // v56：终检关（R 级 5 关 / P 级 6 关）看 adv，其余关看 ok。
      if ((r.stage === 5 || r.stage === 6 || r.stage === 7) ? r.adv : (r.ok && r.pass !== false)) (cleared[r.stage] || (cleared[r.stage] = new Set())).add(r.en); // v63 同上
    });
    return cleared;
  }
  function ladderSetWords() {
    const byEn = new Map(db.words.map((w) => [w.en, w]));
    const set = new Map();
    buildFlowQueue().forEach((w) => set.set(w.en, w));
    (db.dayLog || []).forEach((r) => { const w = byEn.get(r.en); if (w && !set.has(r.en)) set.set(r.en, w); });
    // v30：当前批的词永远在闯关词表里（哪怕今天的到期/新词队列已经轮过去了），
    // 否则跨天打开会发现昨天的批次不在表里、进度对不上。
    if (Array.isArray(db.batchEns)) db.batchEns.forEach((en) => { const w = byEn.get(en); if (w && !set.has(en)) set.set(en, w); });
    return Array.from(set.values());
  }
  /* ---- 分批闯关（2026-11-24）：一天的词不再一口气全压上来，先切一批，
   *      这一批六关打完再切下一批。每词的过关进度由 dayLog 记录推导
   *      （ladderCleared）；v30 起当前批的进度另有快照（db.batchProg）跨天保留，
   *      批次名单也不再按天过期：一批没打完，明天打开接着打。 ---- */
  // v55：批次总量三档提到 [20, 25, 30]，默认 25（旧默认 15）。
  // 偏好键加 V55 后缀：旧键若存过 15 会把用户钉在旧档，改键后各端统一回新默认。
  const BATCH_SIZES = [10, 15, 20]; // v66 批 25→15
  // v55：每批新词保底个数。到期组上限 = 总量 - BATCH_NEW_MIN，保证每批都有新词。
  const BATCH_NEW_MIN = 0; // v66 取消新词保底，due 优先填批
  function batchSize() {
    let v = 15;
    try { v = parseInt(localStorage.getItem('wordsBatchSizeV66') || '', 10); } catch (e) {}
    return BATCH_SIZES.indexOf(v) >= 0 ? v : 15;
  }
  function setBatchSize(n) {
    if (BATCH_SIZES.indexOf(n) < 0) return;
    try { localStorage.setItem('wordsBatchSizeV66', String(n)); } catch (e) {}
    // 当前批还没开打（任何一关都没留下过关记录，含跨天快照）时按新大小重切；开打后只影响下一批
    const bi = batchInfo();
    if (bi && !bi.complete) {
      const cl = ladderCleared();
      const touched = Object.keys(cl).some((k) => cl[k] && Array.from(cl[k]).some((en) => bi.set.has(en)));
      if (!touched) cutBatch();
    }
  }
  function batchInfo() {
    if (!Array.isArray(db.batchEns) || !db.batchEns.length) return null;
    // v30：批次不再按天过期（旧版 batchDay !== studyDayKey() 就作废，正是
    // 「昨晚打的关今天没了」的元凶之一）；batchDay 只留作切批日期的记录。
    const valid = new Set(db.words.map((w) => w.en));
    const ens = db.batchEns.filter((en) => valid.has(en));
    if (!ens.length) return null;
    const cleared = ladderCleared();
    const byEn = new Map(db.words.map((w) => [w.en, w]));
    let done = 0;
    ens.forEach((en) => { const w = byEn.get(en); if (w && wordBatchDone(w, cleared)) done++; });
    return { ens: ens, set: new Set(ens), done: done, complete: done >= ens.length };
  }
  // v55：切批保证「复习 + 新词」双通道。旧逻辑 rest.slice(0, N) 按到期优先
  // 顺序截取，到期词一多就把新词挤到 0（七周只学 53 词的根因）。
  // 新规则：每批总量 = batchSize()（默认 25）；到期组上限 = 总量 - BATCH_NEW_MIN，
  // 新词组每批至少 BATCH_NEW_MIN 个（有货的前提下），剩余位置给当天答过但
  // 既非到期也非新词的零星词；三组内部都保持原顺序。
  // 速度账：新词货源每天 30 个（FLOW_NEW_COUNT），每批至少 10 个新词，
  // 每天 3 批即 30 个新词；到期组每批上限 15 个，4 批可清 60 个到期词。
  // 批次本身不爆炸（单批仍 ≤30 词）；量大靠一天多批（“再来一批”）消化。
  // v56：今天已首编过的易混词组（从当天答题记录 + 今日词表推导）。
  // 同组另一个词今天不再首编——「同天不同批」也不行，直到各自过 R。
  function usedConfusableGroupsToday() {
    const used = new Set();
    const touched = new Set();
    (db.dayLog || []).forEach((r) => {
      if (!r || !r.en) return;
      touched.add(r.en);
      const gi = CONFUSABLE_MAP.get(r.en);
      if (gi != null) used.add(gi);
    });
    (db.today && db.today.ids || []).forEach((id) => {
      const w = byId(id);
      if (!w) return;
      touched.add(w.en);
      const gi = CONFUSABLE_MAP.get(w.en);
      if (gi != null) used.add(gi);
    });
    return { used: used, touched: touched };
  }

  function pickBatch(rest, total) {
    // v56 易混隔离（日级）：只拦「首编」新词——今天已首编过的组，
    // 其余成员今天不进批；到期复习词不是首编，不拦。
    const dayIso = usedConfusableGroupsToday();
    const dayBlocked = (w) => {
      const gi = CONFUSABLE_MAP.get(w.en);
      return gi != null && dayIso.used.has(gi) && !dayIso.touched.has(w.en);
    };
    const due = rest.filter(isDueReview);
    const fresh = freqSort(rest.filter(isNew).filter(levelOk).filter((w) => !dayBlocked(w))).slice(0, newWordsToday()); // v66 高频序+门控；分级过滤只拦新词
    const other = rest.filter((w) => !isDueReview(w) && !isNew(w));
    // v56 修复（Claude 审查 Finding 1d）：due 里优先放非重置词，重置词最多 1 个——
    // 原代码先切前 15 个到期词再过滤重置词，非重置到期词会被重置词挤出。
    const rqSetEarly = new Set((db.resetQueue || []).map((x) => x.en));
    const dueNonRq = due.filter((w) => !rqSetEarly.has(w.en));
    const dueRq = due.filter((w) => rqSetEarly.has(w.en));
    const dueReordered = dueNonRq.concat(dueRq.slice(0, 1));
    const takeDue = dueReordered.slice(0, total); // v66 due 优先填满
    const takeFresh = fresh.slice(0, Math.max(0, total - takeDue.length));
    const takeOther = other.slice(0, Math.max(0, total - takeDue.length - takeFresh.length));
    let picked = takeDue.concat(takeFresh, takeOther);
    // v56 修复（Claude 审查 Finding 1c）：重置词已在 takeDue 里限到 1 个，旧的 rqSeen 过滤块删除。
    // 若批次未满（到期词不足），从 fresh 里补到 total（fresh 已做 dayBlocked 过滤）。
    if (picked.length < total) {
      const keptEns2 = new Set(picked.map((w) => w.en));
      const freshLeft2 = fresh.filter((w) => !keptEns2.has(w.en));
      for (const w of freshLeft2) {
        if (picked.length >= total) break;
        picked.push(w);
      }
    }
    // v56 易混隔离（批级）：同一组易混词不进同一批（被踢出的改天再编）。
    // 隔离后若新词不足 10 个，从剩余新词里补（仍遵守隔离 + 日级）。
    const iso = isolateConfusables(picked);
    if (!iso.dropped.length) return picked;
    const keptEns = new Set(iso.kept.map((w) => w.en));
    const droppedEns = new Set(iso.dropped.map((w) => w.en));
    const out = iso.kept.slice();
    const freshLeft = fresh.filter((w) => !keptEns.has(w.en) && !droppedEns.has(w.en));
    // v56 修复（隔离回填补满）：隔离踢词后若批次未满，继续从剩余新词里补到 total（仍遵守隔离 + 日级）。
    // 原代码只补到 BATCH_NEW_MIN（10 个新词），隔离踢掉 principal/quite 后批次会卡在 23 而不是 25。
    let added = 0;
    for (const w of freshLeft) {
      if (out.length >= total) break;
      const gi = CONFUSABLE_MAP.get(w.en);
      if (gi != null && out.some((x) => CONFUSABLE_MAP.get(x.en) === gi)) continue;
      out.push(w);
      added++;
    }
    return out.slice(0, total);
  }
  function cutBatch() {
    checkLadderDay();
    const cleared = ladderCleared();
    const rest = ladderSetWords().filter((w) => !wordBatchDone(w, cleared));
    db.batchDay = studyDayKey();
    db.batchEns = pickBatch(rest, batchSize()).map((w) => w.en);
    // v30：新一批从零建进度快照（旧批的快照随旧名单一起作废）
    db.batchProg = db.batchEns.length
      ? { ens: db.batchEns.slice(), cleared: {}, streaks: {}, score: { right: 0, wrong: 0, fuzzy: 0 }, updatedAt: Date.now() }
      : null;
    save();
    return db.batchEns.slice();
  }
  function ensureBatch() {
    checkLadderDay();
    const bi = batchInfo();
    if (bi) return bi;
    const cleared = ladderCleared();
    const rest = ladderSetWords().filter((w) => !wordBatchDone(w, cleared));
    if (!rest.length) return null;
    cutBatch();
    return batchInfo();
  }
  function batchRestCount() {
    const bi = batchInfo();
    if (!bi) return 0;
    const cleared = ladderCleared();
    return ladderSetWords().filter((w) => !bi.set.has(w.en) && !wordBatchDone(w, cleared)).length;
  }
  function ladderQueue(stage) {
    const cleared = ladderCleared();
    const bi = batchInfo();
    return ladderSetWords().filter((w) => {
      if (bi && !bi.set.has(w.en)) return false;
      // v30：选关图上点哪关打哪关——队列只看这个词在「这一关」过没过，
      // 不再要求先把前面几关依次打完（旧版逐关解锁正是「找不到下一关」的根源）。
      // v56 过关判定：1~4 关看 ok 记录，终检关（R 级 5 关 / P 级 6 关）看 adv
      // （拼写推进 SRS）；不适用于本词级别的关直接算过。
      return !stageDoneFor(w, stage, cleared);
    });
  }
  function ladderDone() {
    const set = ladderSetWords();
    if (!set.length) return false;
    const cleared = ladderCleared();
    return set.every((w) => wordBatchDone(w, cleared));
  }
  function nextStageToPlay() {
    for (let k = 1; k <= V56_STAGE_COUNT; k++) if (ladderQueue(k).length) return k;
    return 0;
  }
  // v73：第 2 关分段衔接——R 级选择认读段结束后，待自动衔接的 P 级闪卡词表
  // （只有 startStage(2) 在混合批次时才置位；finishSession 消费，closeSession 清除）。
  let stage2PendingP = null;
  function startStage(stage) {
    const def = STAGES[stage];
    if (!def) return;
    ensureBatch();
    const bi = batchInfo();
    if (bi && bi.complete) {
      if (ladderDone()) return toast('今天的闯关全部过完了 🎉');
      try { renderLadder(); } catch (e) {}
      return toast('这一批已经全部过关 🎉 回闯关区开始下一批吧');
    }
    const q = ladderQueue(stage);
    if (!q.length) {
      if (ladderDone()) return toast('今天的闯关全部过完了 🎉');
      const nx = nextStageToPlay();
      if (nx && nx !== stage) { toast('第 ' + stage + ' 关本批已经全部过关 ✓ 带你去第 ' + nx + ' 关'); return startStage(nx); }
      return toast('第 ' + stage + ' 关本批已经全部过关 ✓');
    }
    // v56：第 1 关开始前，本批新词先走 6 步编码（只编今天还没编过的），
    // 编完自动进第 1 关。编码不推进 SRS，过关在终检关。
    if (stage === 1) {
      const fresh = q.filter((w) => isNew(w) && !encodedToday(w.en));
      if (fresh.length && startEncodeSession(fresh, { type: 'stage', stage: 1 })) return;
    }
    // v73：第 2 关（认读 中→英）按级别分流——R 级词只要求识别，不再做
    // 「看中文默想英文」的产出：改走选择认读（给中文，在 4 个英文里认出
    // 目标词），过关口径与闪卡完全一致（两遍隔开答对，记录同为第 2 关）。
    // P 级词保持闪卡默想不变。混合批次先走 R 选择段，结算时自动衔接
    // P 闪卡段（见 finishSession 的 v73 衔接）；只有一段时直接进那一段。
    if (stage === 2) {
      const rWords = q.filter((w) => tierOf(w) === 'R');
      const pWords = q.filter((w) => tierOf(w) === 'P');
      if (rWords.length && pWords.length) stage2PendingP = pWords;
      if (rWords.length) {
        sess._stagePreset = 2;
        sess._variantPreset = null;
        startSession(rWords, 'choice', 'zh2en');
        toast('第 2 关 · 认读 中→英：R 级 ' + rWords.length + ' 词做选择认读' +
          (pWords.length ? '，之后自动接 P 级闪卡' : ''));
        return;
      }
      // 只有 P 级词：落到下面原闪卡流程，行为不变。
    }
    sess._stagePreset = stage;
    sess._variantPreset = def.variant || null;
    startSession(q, def.mode, def.dir);
    toast('第 ' + stage + ' 关 · ' + def.name + '（' + q.length + ' 词）');
  }
  function batchChipsEl() {
    const chips = el('div', 'ladder-batch-chips');
    chips.style.cssText = 'display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin:8px 0';
    BATCH_SIZES.forEach((n) => {
      const c = el('button', 'ladder-btn', String(n));
      c.type = 'button';
      if (batchSize() === n) c.style.cssText = 'outline:2px solid currentColor;font-weight:700';
      c.addEventListener('click', () => { setBatchSize(n); renderLadder(); });
      chips.appendChild(c);
    });
    return chips;
  }
  function renderLadder() {
    const box = $('#ladder-stages');
    if (!box) return;
    checkLadderDay();
    const set = ladderSetWords();
    const cleared = ladderCleared();
    const bi = batchInfo();
    const dayDone = set.length > 0 && set.every((w) => wordBatchDone(w, cleared));
    const clearedN = set.filter((w) => wordBatchDone(w, cleared)).length;
    box.textContent = '';
    const note = $('#ladder-note');
    if (note) note.textContent = '今日词表 ' + set.length + ' 词 · 每答一题立刻存档同步 · 批次进度跨天保留：没打完的关明天接着打，不用从第 1 关重来 · 只有终检关（R 级第 5 关认读 / P 级第 6 关造句）过关才算学会、才推进复习日期；R 级词不要求拼写。';
    // v56：重置队列独立渲染（不在 #ladder-stages 里），放在开头——
    // renderLadder 的「先选一批」分支会提前 return，放在末尾会漏渲染。
    renderResetQueue();

    // 今天有词、还没切批：先选一批大小，一批六关打完再换下一批
    if (set.length && !dayDone && !bi) {
      const head = el('div', 'ladder-batch-head');
      head.appendChild(el('div', 'ladder-batch-title', '一批一组：先选这一批有多少个词'));
      head.appendChild(el('div', 'ladder-batch-sub', '今天共 ' + set.length + ' 词 · 已过关 ' + clearedN + ' · 还剩 ' + (set.length - clearedN) + ' 词'));
      head.appendChild(batchChipsEl());
      const go = el('button', 'ladder-btn', clearedN ? '开始下一批' : '开始第一批');
      go.type = 'button';
      go.addEventListener('click', () => {
        ensureBatch();
        renderLadder();
        const k = nextStageToPlay();
        if (k) startStage(k);
      });
      head.appendChild(go);
      box.appendChild(head);
      const st0 = $('#ladder-state');
      if (st0) st0.textContent = '先选一批';
      return;
    }

    const scope = bi ? set.filter((w) => bi.set.has(w.en)) : set;
    if (bi && !bi.complete) {
      const head = el('div', 'ladder-batch-head');
      head.appendChild(el('div', 'ladder-batch-title', '本批 ' + bi.ens.length + ' 词 · 已过关 ' + bi.done + ' / ' + bi.ens.length));
      head.appendChild(el('div', 'ladder-batch-sub', '这一批六关打完再换下一批 · 后面还排着 ' + batchRestCount() + ' 词'));
      const chips = batchChipsEl();
      chips.insertBefore(el('span', 'ladder-batch-lbl', '下一批大小：'), chips.firstChild);
      head.appendChild(chips);
      box.appendChild(head);
    }
    // v30 选关图：关卡节点平铺在外面，点哪关打哪关（不再逐关解锁）。
    // v56：6 关；状态：已完成 ✓ / 进行中（第一个没打完的关，高亮）/ 未开始；
    // 第 1~3 关标「认读热身」，第 4 关标「拼写 · 仅 P 级」，
    // 第 5 关标「终检认读 · 仅 R 级 · 过关才算学会」，第 6 关标「终检造句 · 仅 P 级 · 过关才算学会」。
    // 不适用于本词级别的关直接算过（stageDoneFor）。
    const nxStage = nextStageToPlay();
    const map = el('div', 'ladder-map');
    for (let k = 1; k <= V56_STAGE_COUNT; k++) {
      const def = STAGES[k];
      const doneN = scope.filter((w) => stageDoneFor(w, k, cleared)).length;
      const total = scope.length;
      const stageCleared = total > 0 && doneN === total;
      const batchCleared = !!(bi && bi.complete);
      const isDoneNode = stageCleared || batchCleared;
      const isCurrent = !isDoneNode && k === nxStage;
      const node = el('button', 'ladder-node' + (isDoneNode ? ' is-done' : '') + (isCurrent ? ' is-current' : ''));
      node.type = 'button';
      node.dataset.stage = String(k);
      node.appendChild(el('span', 'ladder-node-badge', stageCleared ? '✓' : String(k)));
      node.appendChild(el('span', 'ladder-node-name', '第 ' + k + ' 关 · ' + def.name));
      node.appendChild(el('span', 'ladder-node-tag',
        k <= 3 ? '热身 · 不推进日期' : (k === 4 ? '拼写 · 仅 P 级 · 热身' : (k === 5 ? '终检 · 仅 R 级 · 过关才算学会' : '终检 · 仅 P 级 · 过关才算学会'))));
      node.appendChild(el('span', 'ladder-node-prog', total ? doneN + ' / ' + total : '0 词'));
      node.appendChild(el('span', 'ladder-node-state',
        isDoneNode ? '✓ 已完成' : (isCurrent ? '▶ 进行中' : (doneN > 0 ? '进行中' : '未开始'))));
      node.disabled = !total;
      node.addEventListener('click', () => {
        if (stageCleared) return toast('第 ' + k + ' 关本批已经全部完成 ✓');
        startStage(k);
      });
      map.appendChild(node);
    }
    box.appendChild(map);
    try { padFocusStage(nxStage); } catch (e) {}
    if (bi && bi.complete && !dayDone) {
      const restN = batchRestCount();
      const panel = el('div', 'ladder-batch-done');
      panel.appendChild(el('div', 'ladder-batch-title', '这一批 ' + bi.ens.length + ' 词全部过关 🎉'));
      panel.appendChild(el('div', 'ladder-batch-sub', '本批完成 · 今天还剩 ' + restN + ' 词没过关'));
      const acts = el('div', 'ladder-batch-actions');
      acts.style.cssText = 'display:flex;gap:8px;flex-wrap:wrap;margin-top:8px';
      const more = el('button', 'ladder-btn', '再来一批（' + Math.min(batchSize(), restN) + ' 词）');
      more.type = 'button';
      more.addEventListener('click', () => {
        cutBatch();
        renderLadder();
        const k = nextStageToPlay();
        if (k) startStage(k);
      });
      const stop = el('button', 'ladder-btn', '今天到这');
      stop.type = 'button';
      stop.addEventListener('click', () => {
        db.batchEns = [];
        db.batchProg = null;
        save();
        renderLadder();
        toast('好，今天到这。想继续随时回来开始下一批');
      });
      acts.appendChild(more);
      acts.appendChild(stop);
      panel.appendChild(acts);
      box.appendChild(panel);
    }
    const st = $('#ladder-state');
    if (st) st.textContent = !set.length ? '今天没有词' : (dayDone ? '全部过关 🎉' : (bi && bi.complete ? '本批完成 🎉' : '下一关：第 ' + (nextStageToPlay() || 1) + ' 关'));
  }

  /* ------------------------------------------------------------------ *
   * v56：重置队列 UI + 单练 + 换锚点 / 降级 R-only
   * ------------------------------------------------------------------ */
  // v69：锚点回测会话：今天到期的锚点词（单次最多 20 个），
  // 无提示看英说中；过了关闭，没过按 1/3/7 天回炉（recordAnchorTest）。
  function startAnchorTestSession() {
    const due = anchorTestsDue();
    if (!due.length) return toast('今天没有到期的锚点回测');
    const words = due.slice(0, 20).map((it) => getWord(it.en)).filter(Boolean);
    if (!words.length) return toast('今天没有到期的锚点回测');
    sess._anchorTestPreset = true;
    startSession(words, 'anchortest', 'en2zh');
    toast('锚点回测：' + words.length + ' 个词。不看锚点说意思；有易混词的，两个都分清才算过。');
  }

  // 锚点回测卡：正面只有英文（+易混词的英文），翻开核对后才给中文与锚点。
  function renderAnchorTest(w, wordEl, phon, prompt) {
    if (sess.atWordId !== w.id) { sess.atWordId = w.id; sess.atSub = 'front'; }
    const area = $('#answer-area');
    area.textContent = '';
    area.className = 'answer-area';
    const fb = $('#study-feedback');
    fb.textContent = '';
    fb.className = 'study-feedback';
    // v72：上一词的解析区与独立工具条不带进新卡（解析区只在答后由
    // grade() 填，答前必须为空；工具条每卡重挂，防跨卡残留/重复）。
    const pab72 = $('#post-answer-v72');
    if (pab72) pab72.textContent = '';
    try { document.querySelectorAll('[data-wn-standalone]').forEach((n) => n.remove()); } catch (e) {}
    const holder = el('div');
    holder.style.cssText = 'width:100%;text-align:center;';
    setHead(wordEl, phon, w.en, w.phonetic || '', '', false);
    wordEl.textContent = w.en;
    phon.textContent = w.phonetic || '';
    const partner = confusablePartner(w);
    const qi = resetQueueFind(w.en);
    const myAnchor = qi >= 0 ? (db.resetQueue[qi].anchor || '') : '';
    if (sess.atSub !== 'back') {
      prompt.textContent = '锚点回测 · 不看锚点，出声说出中文意思';
      if (partner) {
        const pLine = el('div', 'anchortest-partner', '易混词：' + partner.en + ' —— 它的意思也要能分清，两个都对才算过');
        pLine.style.cssText = 'font-size:15px;line-height:1.6;margin:10px 0;color:#c78a2d;font-weight:600;';
        holder.appendChild(pLine);
      }
      const flip = el('button', 'primary-button', '说完了，翻开核对 →');
      flip.type = 'button';
      flip.style.marginTop = '12px';
      flip.addEventListener('click', () => { sess.atSub = 'back'; renderCard(); });
      holder.appendChild(flip);
      area.appendChild(holder);
      if (!pronBlocked(w.en)) speak(w.en, $('#big-sound'));
      return;
    }
    prompt.textContent = '锚点回测 · 核对：你说的和它对得上吗';
    const zhLine = el('div', 'encode-zh', w.en + '　=　' + w.zh);
    zhLine.style.cssText = 'font-size:19px;line-height:1.6;margin:10px 0;font-weight:600;';
    holder.appendChild(zhLine);
    if (partner) {
      const pz = el('div', 'anchortest-partner-zh', '易混词 ' + partner.en + '　=　' + partner.zh);
      pz.style.cssText = 'font-size:16px;line-height:1.6;margin:6px 0;';
      holder.appendChild(pz);
    }
    if (myAnchor) {
      const aLine = el('div', 'encode-anchor', '你的锚点：' + myAnchor);
      aLine.style.cssText = 'font-size:14px;line-height:1.6;margin:8px 0;color:#2ca58d;';
      holder.appendChild(aLine);
    }
    const row = el('div');
    row.style.cssText = 'display:flex;gap:10px;justify-content:center;margin-top:12px;flex-wrap:wrap;';
    let rated = false;
    const rate = (passed, fuzzy) => {
      if (rated) return;
      rated = true;
      const okAll = passed && !fuzzy;
      recordAnchorTest(w.en, okAll);
      emitSnapshot(w, okAll);
      setCell(w.id, okAll ? 2 : 0);
      const it2 = db.resetQueue[resetQueueFind(w.en)];
      fb.textContent = okAll
        ? '✓ 锚点回测通过，这个词的锚点关闭了。'
        : '✗ 这次没过：锚点回炉，下次回测 ' + (it2 && it2.anchor_test_due ? new Date(it2.anchor_test_due).toLocaleDateString('zh-CN') : '待排') + '。';
      fb.className = 'study-feedback';
      setTimeout(nextCard, 1500);
    };
    const okB = el('button', 'primary-button', partner ? '✓ 两个都分清了' : '✓ 说对了');
    okB.type = 'button';
    okB.addEventListener('click', () => rate(true, false));
    const fzB = el('button', 'outline-button', '模糊');
    fzB.type = 'button';
    fzB.addEventListener('click', () => rate(true, true));
    const noB = el('button', 'outline-button', partner ? '✗ 有一个没分清' : '✗ 没说对');
    noB.type = 'button';
    noB.addEventListener('click', () => rate(false, false));
    row.appendChild(okB);
    row.appendChild(fzB);
    row.appendChild(noB);
    holder.appendChild(row);
    area.appendChild(holder);
  }

  // 重置单练：今天可排的重置词（每天最多 5 个），R 级认读（英→汉闪卡自评）。
  // 过关（终检 adv）后自动从队列毕业（见 grade()）。
  function startResetSession() {
    const due = resetQueueDueToday();
    if (!due.length) return toast('重置队列今天没有可练的词');
    const words = due.map((it) => getWord(it.en)).filter(Boolean);
    if (!words.length) return toast('重置队列今天没有可练的词');
    sess._stagePreset = 0;
    startSession(words, 'card', 'en2zh');
    toast('重置单练：' + words.length + ' 个词，带锚点认读（英→汉）');
  }

  // 换锚点：卡住超 7 天的词换一个区分角度（优先用词库 hook，其次音节切分）。
  function rotateAnchor(en) {
    const i = resetQueueFind(en);
    if (i < 0) return;
    const w = getWord(en);
    if (!w) return;
    const cur = db.resetQueue[i].anchor || '';
    const cands = [];
    if (w.hook && w.hook !== cur) cands.push(w.hook);
    const sp = syllableSplit(w.en);
    if (sp.indexOf('-') > 0) cands.push('拼写 ' + sp + ' → ' + (w.zh || ''));
    if (RESET_ANCHORS[w.en] && RESET_ANCHORS[w.en] !== cur) cands.push(RESET_ANCHORS[w.en]);
    const next = cands.find((c) => c && c !== cur) || cur;
    db.resetQueue[i].anchor = next;
    db.resetQueue[i].lastAnchorAt = Date.now();
    db.resetQueue[i].tries = 0;
    save();
    syncProgressNow();
    renderResetQueue();
    toast('已换锚点：' + en);
  }

  // 降级为 R-only：P 级词卡住超 7 天后，改为只要求识别（不拼写、不造句）。
  function demoteToR(en) {
    if (!Array.isArray(db.rOnly)) db.rOnly = [];
    if (db.rOnly.indexOf(en) < 0) db.rOnly.push(en);
    save();
    syncProgressNow();
    renderResetQueue();
    toast(en + ' 已降级为 R-only（只认不拼）');
  }

  function renderResetQueue() {
    const box = $('#reset-queue');
    if (!box) return;
    box.textContent = '';
    const q = db.resetQueue || [];
    if (!q.length) {
      box.appendChild(el('div', 'reset-queue-empty', '重置队列是空的 —— 卡住的词（同一批错 2 次 / 阶段 0-1 停滞）会自动进来，带一句话区分锚点单练。'));
      return;
    }
    const due = resetQueueDueToday();
    const head = el('div', 'reset-queue-head');
    head.appendChild(el('div', 'reset-queue-title', '重置队列 · ' + q.length + ' 个词（今天可排 ' + due.length + ' 个，每天最多 5 个）'));
    head.appendChild(el('div', 'reset-queue-sub', '卡住的词不硬刷：带锚点单练，过关即毕业；卡住超 7 天换锚点或降级为 R-only。'));
    box.appendChild(head);
    // v69：锚点回测入口 + 每日审计（有锚点未回测数，目标 0）。
    const au = anchorAudit();
    const atDue = anchorTestsDue();
    const audit = el('div', 'reset-queue-sub');
    audit.style.cssText = 'margin:6px 0;';
    audit.textContent = '锚点审计：已建锚点 ' + au.anchored + ' 个 · 未回测 ' + au.untested + ' 个（目标 0） · 未通过 ' + au.unpassed + ' 个 · 无回测排期 ' + au.unscheduled + ' 个（必须 0） · 今日到期 ' + au.dueToday + ' 个';
    box.appendChild(audit);
    if (atDue.length) {
      const goAt = el('button', 'ladder-btn', '🎯 开始锚点回测（今天到期 ' + atDue.length + ' 个，无提示看英说中）');
      goAt.type = 'button';
      goAt.style.cssText = 'margin:6px 0 10px;';
      goAt.addEventListener('click', startAnchorTestSession);
      box.appendChild(goAt);
    }
    const list = el('div', 'reset-queue-list');
    q.forEach((it) => {
      const w = getWord(it.en);
      if (!w) return;
      const days = Math.max(0, Math.floor((Date.now() - (it.addedAt || Date.now())) / DAY));
      const stuck = days >= 7 && srsOf(w).stage <= 1;
      const row = el('div', 'reset-queue-row' + (stuck ? ' is-stuck' : ''));
      row.appendChild(el('span', 'rq-en', it.en + (tierOf(w) === 'P' ? ' · P' : ' · R')));
      row.appendChild(el('span', 'rq-anchor', (it.anchor || anchorFor(w) || '') + (stuck ? '　⚠ 已卡 ' + days + ' 天' : '')));
      if (anchorHas(it)) {
        let st;
        if (+it.anchor_passed) st = '锚点回测 ✓ 已通过';
        else if (!+it.anchor_test_due) st = '锚点回测 ⚠ 无排期';
        else if (+it.anchor_test_due <= Date.now()) st = '锚点回测 🎯 今天到期' + (+it.anchor_tested ? '（回炉）' : '（未回测）');
        else st = '锚点回测 ' + new Date(+it.anchor_test_due).toLocaleDateString('zh-CN') + ' 到期' + (+it.anchor_tested ? '（回炉）' : '（未回测）');
        const stEl = el('span', 'rq-anchor-state', st);
        stEl.style.cssText = 'font-size:12px;opacity:.85;';
        row.appendChild(stEl);
      }
      const acts = el('span', 'rq-acts');
      const rot = el('button', 'rq-btn', '换锚点');
      rot.type = 'button';
      rot.addEventListener('click', () => rotateAnchor(it.en));
      acts.appendChild(rot);
      if (tierOf(w) === 'P') {
        const dem = el('button', 'rq-btn', '降级 R-only');
        dem.type = 'button';
        dem.addEventListener('click', () => demoteToR(it.en));
        acts.appendChild(dem);
      }
      row.appendChild(acts);
      list.appendChild(row);
    });
    box.appendChild(list);
    const go = el('button', 'ladder-btn', due.length ? '开始重置单练（' + due.length + ' 词）' : '今天没有可排的重置词');
    go.type = 'button';
    go.disabled = !due.length;
    go.addEventListener('click', startResetSession);
    box.appendChild(go);
  }
  // 旧版 pendingSync 是整轮摘要：首次启动 v28 时拆成逐条记录补传（服务器按词+时间戳去重）
  function stageFromLegacy(mode, dir) {
    if (mode === 'choice') return dir === 'zh2en' ? 4 : 3;
    if (mode === 'listen') return 5;
    if (mode === 'spell') return dir === 'zh2en' ? 7 : 0;
    return 0;
  }
  function rescueLegacySync() {
    if (db.legacyFlushed) return;
    db.legacyFlushed = true;
    const q = Array.isArray(db.pendingSync) ? db.pendingSync : [];
    let n = 0;
    q.forEach((s) => {
      const base = Date.parse(s && s.date) || Date.now();
      const words = Array.isArray(s && s.words) ? s.words : [];
      words.forEach((x, i) => {
        if (!x || typeof x.en !== 'string') return;
        const rec = {
          id: 'lg' + base.toString(36) + '-' + i,
          en: x.en, stage: stageFromLegacy(s.mode, s.dir), mode: s.mode || '', dir: s.dir || '',
          ok: !!x.ok, ts: base + i, legacy: true
        };
        db.outbox = db.outbox || [];
        db.outbox.push(rec);
        if (studyDayKey(rec.ts) === studyDayKey()) { db.dayLog = db.dayLog || []; db.dayLog.push(rec); }
        n++;
      });
    });
    if (n) { save(); setTimeout(flushOutbox, 800); }
  }

  /* ------------------------------------------------------------------ *
   * 4. 粒子引擎（一处 rAF 驱动两套画布，页签不可见时自动停）
   * ------------------------------------------------------------------ */
  const Particles = (function () {
    const bgC = $('#bg-canvas');
    const fxC = $('#fx-canvas');
    if (!bgC || !fxC) return { burst() {}, ring() {}, enabled: () => false, setEnabled() {} };

    const bgx = bgC.getContext('2d');
    const fxx = fxC.getContext('2d');
    const reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    let W = 0, H = 0, dpr = 1;
    let enabled = !reduceMotion && db.settings.fx !== false;
    let motes = [], fx = [], raf = 0, last = 0, running = false;

    const GLYPHS = 'abcdefghijklmnopqrstuvwxyz';
    const INK = ['rgba(111,117,234,', 'rgba(94,207,177,', 'rgba(242,185,63,', 'rgba(214,120,160,'];

    function resize() {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      W = window.innerWidth;
      H = window.innerHeight;
      [bgC, fxC].forEach((c) => {
        c.width = Math.floor(W * dpr);
        c.height = Math.floor(H * dpr);
        c.style.width = W + 'px';
        c.style.height = H + 'px';
      });
      bgx.setTransform(dpr, 0, 0, dpr, 0, 0);
      fxx.setTransform(dpr, 0, 0, dpr, 0, 0);
      seedMotes();
    }

    function seedMotes() {
      const n = clamp(Math.round((W * H) / 34000), 14, 58);
      motes = [];
      for (let i = 0; i < n; i++) {
        motes.push({
          x: Math.random() * W,
          y: Math.random() * H,
          r: 1 + Math.random() * 1.9,
          vy: -0.08 - Math.random() * 0.22,
          vx: (Math.random() - 0.5) * 0.12,
          a: 0.1 + Math.random() * 0.26,
          c: INK[(Math.random() * INK.length) | 0],
          ph: Math.random() * Math.PI * 2
        });
      }
      glyphs = [];
      const gn = clamp(Math.round(W / 190), 3, 9);
      for (let i = 0; i < gn; i++) {
        glyphs.push({
          x: Math.random() * W,
          y: Math.random() * H,
          ch: GLYPHS[(Math.random() * 26) | 0],
          size: 16 + Math.random() * 26,
          vy: -0.05 - Math.random() * 0.14,
          a: 0.05 + Math.random() * 0.055,
          ph: Math.random() * Math.PI * 2
        });
      }
    }
    let glyphs = [];

    function frame(t) {
      if (!running) return;
      raf = requestAnimationFrame(frame);
      const dt = Math.min(48, t - last || 16);
      last = t;

      /* --- 背景：缓慢上浮的光点与字母 --- */
      bgx.clearRect(0, 0, W, H);
      for (const m of motes) {
        m.ph += 0.008 * (dt / 16);
        m.y += m.vy * (dt / 16);
        m.x += (m.vx + Math.sin(m.ph) * 0.16) * (dt / 16);
        if (m.y < -12) { m.y = H + 12; m.x = Math.random() * W; }
        if (m.x < -12) m.x = W + 12;
        if (m.x > W + 12) m.x = -12;
        bgx.beginPath();
        bgx.arc(m.x, m.y, m.r, 0, Math.PI * 2);
        bgx.fillStyle = m.c + m.a + ')';
        bgx.fill();
      }
      bgx.font = '700 20px "Segoe UI",Arial,sans-serif';
      bgx.textAlign = 'center';
      for (const g of glyphs) {
        g.ph += 0.005 * (dt / 16);
        g.y += g.vy * (dt / 16);
        if (g.y < -40) { g.y = H + 40; g.x = Math.random() * W; }
        bgx.font = '700 ' + g.size + 'px "Segoe UI",Arial,sans-serif';
        bgx.fillStyle = 'rgba(111,117,234,' + (g.a + Math.sin(g.ph) * 0.018) + ')';
        bgx.fillText(g.ch, g.x, g.y);
      }

      /* --- 前景：一次性的爆发粒子 --- */
      fxx.clearRect(0, 0, W, H);
      if (!fx.length) { if (!motes.length) stop(); return; }
      for (let i = fx.length - 1; i >= 0; i--) {
        const p = fx[i];
        p.life -= dt / 1000;
        if (p.life <= 0) { fx.splice(i, 1); continue; }
        p.vy += p.g * (dt / 16);
        p.vx *= p.drag;
        p.vy *= p.drag;
        p.x += p.vx * (dt / 16);
        p.y += p.vy * (dt / 16);
        p.rot += p.vr * (dt / 16);
        const alpha = clamp(p.life / p.max, 0, 1);
        fxx.save();
        fxx.translate(p.x, p.y);
        fxx.rotate(p.rot);
        fxx.globalAlpha = alpha;
        fxx.fillStyle = p.c;
        if (p.shape === 'rect') {
          fxx.fillRect(-p.s / 2, -p.s / 4, p.s, p.s / 2);
        } else {
          fxx.beginPath();
          fxx.arc(0, 0, p.s / 2, 0, Math.PI * 2);
          fxx.fill();
        }
        fxx.restore();
      }
      if (!fx.length && !motes.length) stop();
    }

    function start() {
      if (running || !enabled) return;
      running = true;
      last = performance.now();
      raf = requestAnimationFrame(frame);
    }
    function stop() {
      running = false;
      cancelAnimationFrame(raf);
      raf = 0;
    }

    /** 在 (x,y) 处爆开一簇粒子。kind: 'ok' | 'bad' | 'star' */
    function burst(x, y, kind) {
      if (!enabled) return;
      const pal = kind === 'bad'
        ? ['#ef8a8a', '#e26565', '#f6b6b6', '#d94f4f']
        : kind === 'star'
          ? ['#f2b93f', '#ffd77a', '#ffc94d', '#5ecfb1', '#6f75ea']
          : ['#6f75ea', '#8b8ef3', '#5ecfb1', '#f2b93f', '#ffffff', '#c9cbf5'];
      const n = kind === 'bad' ? 12 : 26;
      for (let i = 0; i < n; i++) {
        const ang = (Math.PI * 2 * i) / n + Math.random() * 0.6;
        const sp = 2.2 + Math.random() * 5.4;
        fx.push({
          x, y,
          vx: Math.cos(ang) * sp,
          vy: Math.sin(ang) * sp - 1.4,
          g: 0.16 + Math.random() * 0.1,
          drag: 0.972,
          s: 3 + Math.random() * 5,
          rot: Math.random() * Math.PI,
          vr: (Math.random() - 0.5) * 0.32,
          c: pal[(Math.random() * pal.length) | 0],
          shape: Math.random() > 0.42 ? 'rect' : 'dot',
          life: 0.85 + Math.random() * 0.7,
          max: 1.55
        });
      }
      start();
    }

    function setEnabled(v) {
      enabled = !!v;
      if (!enabled) {
        fx.length = 0;
        stop();
        bgx.clearRect(0, 0, W, H);
        fxx.clearRect(0, 0, W, H);
      } else {
        start();
      }
    }

    window.addEventListener('resize', () => {
      clearTimeout(resize._t);
      resize._t = setTimeout(resize, 160);
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) stop();
      else if (enabled) start();
    });

    resize();
    if (enabled) start();

    return { burst, setEnabled, enabled: () => enabled };
  })();

  /* ------------------------------------------------------------------ *
   * 5. Toast / 对话框
   * ------------------------------------------------------------------ */
  let toastTimer = 0;
  function toast(msg) {
    const t = $('#toast');
    if (!t) return;
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
  }

  /* ------------------------------------------------------------------ *
   * 6. 朗读
   * ------------------------------------------------------------------ */
  let audioEl = null;
  let voiceWarned = false;

  /* ★ v38（2026-11-29）发音加固之一：系统 TTS 语音列表是异步加载的，
   * 旧版在 speak 时同步 getVoices() 经常拿到空列表/无英文语音 → 静默无声。
   * 新版：全局监听 voiceschanged 缓存英文语音（en-US 优先，其次任意 en），
   * 真正发声前再等一轮（≤700ms）。 */
  let cachedEnVoice = null;
  function pickEnVoice() {
    try {
      const vs = window.speechSynthesis.getVoices() || [];
      return vs.find((x) => /en[-_]US/i.test(x.lang)) || vs.find((x) => /^en([-_]|$)/i.test(x.lang)) || null;
    } catch (e) { return null; }
  }
  function waitEnVoice(ms) {
    return new Promise((resolve) => {
      const v0 = pickEnVoice();
      if (v0) { cachedEnVoice = v0; return resolve(v0); }
      let settled = false;
      const finish = () => {
        if (settled) return; settled = true;
        const v = pickEnVoice();
        if (v) cachedEnVoice = v;
        resolve(v);
      };
      try { window.speechSynthesis.addEventListener('voiceschanged', finish); } catch (e) {}
      setTimeout(finish, ms);
    });
  }
  if ('speechSynthesis' in window) {
    try {
      window.speechSynthesis.addEventListener('voiceschanged', () => {
        const v = pickEnVoice();
        if (v) cachedEnVoice = v;
      });
    } catch (e) {}
  }

  function tts(word) {
    if (!('speechSynthesis' in window)) {
      if (!voiceWarned) { voiceWarned = true; toast('当前浏览器不支持语音朗读'); }
      return Promise.resolve();
    }
    return waitEnVoice(700).then((v) => {
      try {
        const synth = window.speechSynthesis;
        const doSpeak = () => {
          try {
            const u = new SpeechSynthesisUtterance(word);
            u.lang = 'en-US';
            u.rate = 0.88;
            if (v) u.voice = v;
            u.onerror = () => {
              if (!voiceWarned) { voiceWarned = true; toast('朗读失败：系统语音可能缺少英文语音包'); }
            };
            synth.speak(u);
          } catch (e) { /* 忽略 */ }
        };
        /* ★ 避开 Android Chrome 已知坑：cancel() 后同一帧 speak() 的
         * utterance 会被静默吞掉。正忙时先 cancel，延迟 90ms 再发声。 */
        if (synth.speaking || synth.pending) { synth.cancel(); setTimeout(doSpeak, 90); }
        else doSpeak();
      } catch (e) { /* 忽略 */ }
    });
  }

  /* ★ v31（2026-11-27 用户定版）：第 1、2、4 关在「未作答/未揭晓」时
   * 关闭发音——按钮置灰，且按钮/空格/Y 键/手柄/自动发音设置等一切途径
   * 都不出声；作答/揭晓后只恢复按钮手动点读，不自动播。
   * 第 5、6 关发音即题干，不在此列；非关卡（自由学习）不受影响。 */
  /* ★ v42（2026-11-30 用户追加）：第 1 关（闪卡英→汉）例外——英文已在题面、
   * 回忆的是中文，发音不泄题，故第 1 关手动点读（按钮/空格/Y 键/手柄）从一
   * 开始就可用；但自动发音（onStart 出现时/翻卡/onAnswer/onWrong）仍按
   * pronGated() 压住，不新增自动播放。v56：第 3 关是听音（发音即题干）、
   * 第 5 关是终检认读（英文已在题面）、第 6 关是造句（词已给出），均不门控。 */
  const PRON_GATED_STAGES = [1, 2, 4, 5]; // v56：3 关听音本身就是题干、6 关造句词已给出，均不门控
  function pronGated() {
    return !!(sess && sess.active && PRON_GATED_STAGES.indexOf(sess.stage) >= 0);
  }
  function pronBlocked(word) {
    if (!pronGated() || sess.revealed || sess.stage === 1 || sess.stage === 5) return false;
    const cur = byId(sess.queue[sess.pos]);
    return !!cur && String(word || '').trim() === cur.en;
  }
  function refreshSoundBtn() {
    const b = $('#big-sound');
    if (!b) return;
    const blocked = !voiceOn() || (pronGated() && sess.stage !== 1 && sess.stage !== 5 && !sess.revealed);
    b.disabled = blocked;
    b.style.opacity = blocked ? '0.35' : '';
  }

  /* ★ v38（2026-11-29）发音加固之二：顺序兜底链，不再竞速。
   * 旧版只有「有道美音 + 1200ms 保险丝 → 系统 TTS」：手机慢网下音频
   * 经常来不及在 1200ms 内出声，保险丝先触发掉进系统 TTS；而系统 TTS
   * 在缺英文语音包/语音列表未加载/ cancel 竞态时是静默失败的，
   * 于是表现为「很多词没读音」。
   * 新版：有道美音 → 有道英音 → 百度合成音（任意词都能合成，
   * 覆盖率 100%）→ 系统 TTS。每级等到真正出声（playing）才算成功，
   * 失败或超时才进下一级；切级先停上一级，绝不双声；
   * speakSeq 保证新一次朗读会作废旧链。
   * ★ v39（2026-11-29）：手机端实测 v38 仍无声（app.js?v=38 已确认送达），
   * 不再纠缠手机环境——发音改为本站自托管：3,852 个词的有道美音 MP3 已
   * 全部下载到 /words/audio/<词>.mp3，链首第一级就是同源本地文件，
   * 失败才落回 v38 的网络链。 */
  const PRON_CHAIN = [
    { make: (t) => '/words/audio/' + encodeURIComponent(t) + '.mp3', wait: 2500 },
    { make: (t) => 'https://dict.youdao.com/dictvoice?type=2&audio=' + encodeURIComponent(t), wait: 2600 },
    { make: (t) => 'https://dict.youdao.com/dictvoice?type=1&audio=' + encodeURIComponent(t), wait: 2200 },
    { make: (t) => 'https://fanyi.baidu.com/gettts?lan=en&spd=3&source=web&text=' + encodeURIComponent(t), wait: 3200 },
  ];
  let speakSeq = 0;

  function tryPronSource(url, wait) {
    return new Promise((resolve) => {
      let a;
      try { a = new Audio(url); } catch (e) { return resolve(false); }
      audioEl = a;
      let settled = false;
      const finish = (audible) => {
        if (settled) return; settled = true;
        clearTimeout(tm);
        if (!audible) { try { a.pause(); } catch (e) {} }
        resolve(audible);
      };
      const tm = setTimeout(() => finish(false), wait);
      a.addEventListener('playing', () => finish(true));
      a.addEventListener('error', () => finish(false));
      try {
        const p = a.play();
        if (p && typeof p.catch === 'function') p.catch(() => finish(false));
      } catch (e) { finish(false); }
    });
  }

  async function speak(word, btn) {
    if (!voiceOn()) return; // 语音总开关关：一切朗读（自动/手动/答错补读）在此统一静音
    const text = String(word || '').trim();
    if (!text) return;
    if (pronBlocked(text)) return;
    if (btn) {
      btn.classList.add('playing');
      setTimeout(() => btn.classList.remove('playing'), 1000);
    }
    const seq = ++speakSeq;
    if (audioEl) { try { audioEl.pause(); } catch (e) {} audioEl = null; }
    for (const step of PRON_CHAIN) {
      if (seq !== speakSeq) return;
      let audible = false;
      try { audible = await tryPronSource(step.make(text), step.wait); } catch (e) { audible = false; }
      if (audible) return seq;
    }
    if (seq !== speakSeq) return;
    tts(text);
    return seq;
  }

  /* ★ v39（2026-11-29 用户追加）：答错时英文读完，再补读一遍中文意思。
   * 只挂在既有的 onWrong 发音路径上（speakWrong 替换那两处调用点），
   * 触发时机与设置条件（tts=onWrong 且非门控）完全不变，只延长内容。
   * 中文走系统 speechSynthesis 的 zh-CN 语音（国产手机中文语音包齐全，
   * 与缺失的英文包互不影响）；没有中文语音或合成出错一律静默跳过，
   * 不弹提示、不走网络合成。与英文共用 speakSeq：开始新的朗读（切题、
   * 点读别的词）即作废待读的中文；当前题面已不是这个词时也不再补读。 */
  let cachedZhVoice = null;
  function pickZhVoice() {
    try {
      const vs = window.speechSynthesis.getVoices() || [];
      return vs.find((x) => /zh[-_]CN/i.test(x.lang)) || vs.find((x) => /^zh([-_]|$)/i.test(x.lang)) || null;
    } catch (e) { return null; }
  }
  function waitZhVoice(ms) {
    return new Promise((resolve) => {
      const v0 = pickZhVoice();
      if (v0) { cachedZhVoice = v0; return resolve(v0); }
      let vs = [];
      try { vs = window.speechSynthesis.getVoices() || []; } catch (e) {}
      if (vs.length) return resolve(null);  // 列表已加载却没有中文语音 = 真没有
      let settled = false;
      const finish = () => {
        if (settled) return; settled = true;
        const v = pickZhVoice();
        if (v) cachedZhVoice = v;
        resolve(v);
      };
      try { window.speechSynthesis.addEventListener('voiceschanged', finish); } catch (e) {}
      setTimeout(finish, ms);
    });
  }
  if ('speechSynthesis' in window) {
    try {
      window.speechSynthesis.addEventListener('voiceschanged', () => {
        const v = pickZhVoice();
        if (v) cachedZhVoice = v;
      });
    } catch (e) {}
  }

  /* 中文只读「主释义」：剥掉开头的词性标记（n. / vt. / n./v. 等）与
   * [领域] 标注，取第一个分号段；段内 、 罗列时读到约 8 字为止
   * （至少读第一项），避免把一长串同义词全念出来。 */
  function primaryGloss(zh) {
    let s = String(zh || '').trim();
    if (!s) return '';
    s = s.replace(/^[a-z]+\.(?:\/[a-z]+\.)*\s*/i, '');
    s = s.split(/[；;]/)[0];
    s = s.replace(/\[[^\]]*\]/g, '').replace(/\.{3,}|…+/g, '').trim();
    if (!s) return '';
    let out = '';
    const parts = s.split('、');
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i];
      if (!p) continue;
      const cand = out ? out + '、' + p : p;
      if (out && cand.length > 8) break;
      out = cand;
    }
    return out;
  }

  function speakZh(text, seq, en) {
    if (!text || !('speechSynthesis' in window)) return Promise.resolve();
    return waitZhVoice(700).then((v) => {
      if (!v) return;                        // 没有中文语音：静默跳过
      if (seq !== speakSeq) return;          // 已有新的朗读：作废
      const cur = (sess && sess.active) ? byId(sess.queue[sess.pos]) : null;
      if (cur && cur.en !== en) return;      // 题面已经换词：不再补读旧词
      try {
        const u = new SpeechSynthesisUtterance(text);
        u.lang = 'zh-CN';
        u.rate = 0.95;
        u.voice = v;
        u.onerror = () => {};               // 出错静默（不弹提示）
        window.speechSynthesis.speak(u);     // 不 cancel：排在英文之后
      } catch (e) { /* 忽略 */ }
    });
  }

  /* 等英文 MP3 真正播完（speak() 是在 playing 时返回的）；英文走了系统
   * TTS 时合成队列本身有序，无需在此等待。超时 4 秒兜底，绝不挂死。 */
  function waitAudioDone(capMs) {
    return new Promise((resolve) => {
      const a = audioEl;
      if (!a || a.paused || a.ended) return resolve();
      let done = false;
      const finish = () => { if (done) return; done = true; resolve(); };
      a.addEventListener('ended', finish);
      a.addEventListener('pause', finish);
      setTimeout(finish, capMs || 4000);
    });
  }

  async function speakWrong(w) {
    if (!w) return;
    const seq = await speak(w.en);
    if (!seq || seq !== speakSeq) return;
    const gloss = primaryGloss(w.zh);
    if (!gloss) return;
    await waitAudioDone(4000);
    if (seq !== speakSeq) return;
    speakZh(gloss, seq, w.en);
  }

  /* ★ 2026-12-05 用户追加：第 1、2 关答错时，等当前这遍英文播完后再多播
   *   一遍英文读音。不能与前一遍同步连发（speak 会打断正在播的音频，等于
   *   只播一遍），所以先等播完；期间若已切到下一词或已有新的发音，作废。 */
  async function replayEnAfterCurrent(w) {
    if (!w) return;
    const seq = speakSeq;
    await waitAudioDone(4000);
    if (seq !== speakSeq) return;
    if (!sess || !sess.active) return;
    const cur = byId(sess.queue[sess.pos]);
    if (!cur || cur.en !== w.en) return;
    speak(w.en);
  }

  /* ---- 语音设置（主页「语音」组，存 db.settings） ----
   * voice   总开关（缺省开）：关时 speak() 在入口统一静音——自动朗读、
   *         手动点读、答错补读（speakWrong 靠 speak 的 seq 推进）全停，
   *         喇叭按钮由 refreshSoundBtn 一并置灰。
   * tts     朗读时机（旧字段沿用）：onStart 出题时 / onAnswer 答完后 /
   *         both 两次都读；旧值 onWrong（仅答错时读英文+中文）保持原
   *         语义不动，其调用点不经 ttsWhen 改写。
   * ttsReps 自动朗读遍数（缺省 1，可选 2）：只作用于 speakAuto 的
   *         自动路径；手动点读与关卡策略固定一遍。
   * 老存档加载时 settings 以 defaultDb 为底 Object.assign 合并，
   * 缺 voice/ttsReps 自动补缺省（开 / 1 遍），与旧行为一致。 */
  function voiceOn() { return !db.settings || db.settings.voice !== false; }
  function voiceReps() { return db.settings && db.settings.ttsReps === 2 ? 2 : 1; }
  function ttsWhen(when) {
    const m = (db.settings && db.settings.tts) || 'onStart';
    if (when === 'onStart') return m === 'onStart' || m === 'both';
    if (when === 'onAnswer') return m === 'onAnswer' || m === 'both';
    return m === when;
  }

  /* 自动朗读专用：按遍数逐遍顺序播放。每遍都走 speak() 全链（含
   * pronBlocked 门控复查），遍间等前一遍真正播完（waitAudioDone）
   * 才起下一遍，绝不双声叠加；期间出现新的朗读（speakSeq 变化）
   * 即作废后续遍。门控由调用点的 !pronGated() 前置判断 + speak()
   * 内的 pronBlocked 双重把关：被压住时 speak 直接返回空 seq，
   * 一遍都不会读出来。 */
  async function speakAuto(word, btn) {
    if (!voiceOn()) return;
    let seq = await speak(word, btn);
    if (!seq) return;
    const reps = voiceReps();
    for (let i = 1; i < reps; i++) {
      await waitAudioDone(6000);
      if (seq !== speakSeq) return;
      seq = await speak(word, btn);
      if (!seq) return;
    }
  }

  /* ------------------------------------------------------------------ *
   * 7. 视图切换
   * ------------------------------------------------------------------ */
  const VIEW_RENDER = {
    overview: renderOverview,
    library: renderLibrary,
    today: renderTodayPage,
    stats: renderStats
  };

  function switchView(name) {
    if (!VIEW_RENDER[name]) return;
    $$('.nav-item').forEach((b) => b.classList.toggle('active', b.dataset.view === name));
    $$('.view').forEach((v) => v.classList.toggle('active', v.id === 'view-' + name));
    try { VIEW_RENDER[name](); } catch (e) { console.error(e); }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  $$('.nav-item').forEach((b) => b.addEventListener('click', () => switchView(b.dataset.view)));
  $$('[data-view-link]').forEach((b) => b.addEventListener('click', () => switchView(b.dataset.viewLink)));

  /* ------------------------------------------------------------------ *
   * 8. 概览渲染
   * ------------------------------------------------------------------ */
  const WEEK = ['日', '一', '二', '三', '四', '五', '六'];

  function todayStats() {
    return db.stats.days[todayKey()] || { total: 0, correct: 0, count: 0, minutes: 0 };
  }

  function renderOverview() {
    const words = db.words;
    const dueList = words.filter(isDueReview);
    const newList = words.filter(isNew);
    const wrongList = words.filter((w) => srsOf(w).wrong > 0);
    const mastered = words.filter(isMastered).length;
    const today = todayStats();
    const acc = today.total ? Math.round((today.correct / today.total) * 100) : 0;

    // 概览里每个区块都独立容错，一处写错不至于让整页数字为空
    try {
      renderOverviewHead(words, dueList, newList, wrongList, mastered, today, acc);
    } catch (e) { console.error('[overview:head]', e); }
    try {
      renderOverviewCharts(wrongList);
    } catch (e) { console.error('[overview:charts]', e); }
    try {
      renderOverviewPlan(words, dueList, newList, wrongList);
    } catch (e) { console.error('[overview:plan]', e); }
    try {
      renderFocusBars();
    } catch (e) { console.error('[overview:focus]', e); }
    try {
      renderToday();
    } catch (e) { console.error('[overview:today]', e); }
    try {
      renderRows($('#recent-rows'),
        words.filter((w) => srsOf(w).last > 0).sort((a, b) => srsOf(b).last - srsOf(a).last).slice(0, 5),
        'recent-empty');
    } catch (e) { console.error('[overview:recent]', e); }
  }

  function renderOverviewHead(words, dueList, newList, wrongList, mastered, today, acc) {

    // 问候语
    const hour = new Date().getHours();
    $('#greeting').textContent = hour < 6 ? '夜深了' : hour < 12 ? '早上好' : hour < 18 ? '下午好' : '晚上好';
    const now = new Date();
    $('#today-label').textContent = now.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' }).toUpperCase();

    // hero
    $('#remaining-hero').textContent = dueList.length;
    const planHero = $('#plan-hero');
    if (planHero) planHero.textContent = Math.min(words.length, Math.max(+db.settings.size || 20, dueList.length));

    // 指标
    $('#accuracy-value').textContent = acc;
    $('#accuracy-trend').textContent = today.total ? `今天已答 ${today.total} 题` : '今天还没有答题';
    $('#duration-value').textContent = today.minutes || 0;
    $('#duration-trend').textContent = (today.minutes || 0) >= 30 ? '已到 30 分钟封顶，停单词去专业课' : '今日累计 / 封顶 30 分钟'; // v66
    $('#mastered-value').textContent = mastered;
    const coverPct = words.length ? Math.round((mastered / words.length) * 100) : 0;
    $('#mastered-trend').textContent = coverPct + '% 词库覆盖率';
    $('#review-value').textContent = dueList.length;
    $('#review-trend').textContent = newList.length ? `另有 ${newList.length} 个新词未学` : '按记忆曲线到期';

    // 环形进度
    const ring = $('#ring-fill');
    if (ring) {
      const C = 2 * Math.PI * 23;
      ring.style.strokeDasharray = C;
      ring.style.strokeDashoffset = C * (1 - coverPct / 100);
    }
    $('#ring-label').textContent = coverPct + '%';
  }

  function renderOverviewCharts(wrongList) {
    // 近 7 天迷你柱
    const last7 = lastNDays(7);
    const maxC = Math.max(1, ...last7.map((d) => d.count));
    const bars = $('#mini-bars');
    if (bars) {
      bars.textContent = '';
      last7.forEach((d) => {
        const i = el('i');
        i.style.height = clamp(8 + (d.count / maxC) * 92, 8, 100) + '%';
        if (d.count === maxC && maxC > 0) i.classList.add('hot');
        bars.appendChild(i);
      });
    }

    // 30 分钟曲线（正确率火花线）
    const spark = $('#sparkline');
    if (spark) {
      spark.textContent = '';
      const pts = lastNDays(14);
      const vals = pts.map((d) => (d.total ? d.correct / d.total : null));
      const known = vals.filter((v) => v != null);
      if (known.length >= 2) {
        const w = 96, h = 30;
        const d = vals.map((v, i) => {
          const x = (i / (vals.length - 1)) * w;
          const y = h - (v == null ? 0.5 : v) * h;
          return (i ? 'L' : 'M') + x.toFixed(1) + ',' + y.toFixed(1);
        }).join(' ');
        const NS = 'http://www.w3.org/2000/svg';
        const s = document.createElementNS(NS, 'svg');
        s.setAttribute('viewBox', '0 0 ' + w + ' ' + h);
        s.setAttribute('preserveAspectRatio', 'none');
        const p = document.createElementNS(NS, 'path');
        p.setAttribute('d', d);
        p.setAttribute('fill', 'none');
        p.setAttribute('stroke', '#8b8ef3');
        p.setAttribute('stroke-width', '2');
        p.setAttribute('stroke-linecap', 'round');
        p.setAttribute('stroke-linejoin', 'round');
        s.appendChild(p);
        spark.appendChild(s);
      }
    }

    // 错词 chips
    const chips = $('#review-chips');
    if (chips) {
      chips.textContent = '';
      shuffle(wrongList).slice(0, 3).forEach((w) => {
        const i = el('i', null, srsOf(w).wrong + '×');
        i.title = w.en;
        chips.appendChild(i);
      });
      if (!wrongList.length) chips.appendChild(el('i', null, '无'));
    }

  }

  function renderOverviewPlan(words, dueList, newList, wrongList) {
    try { syncDailySize(); } catch (e) {}
    try { syncVoiceUI(); } catch (e) {}
    const doneToday = words.filter((w) => srsOf(w).last >= startOfToday()).length;
    const total = words.length;
    $('#plan-done').textContent = Math.min(doneToday, total);
    $('#plan-total').textContent = total;
    const bar = $('#plan-bar');
    if (bar) bar.style.width = (total ? clamp((doneToday / total) * 100, 0, 100) : 0) + '%';
    $('#plan-new-count').textContent = newList.length
      ? Math.min(newList.length, db.settings.size) + ' 个新词'
      : '已学完';
    $('#plan-review-count').textContent = dueList.length ? dueList.length + ' 个到期' : '暂无到期';
    $('#plan-wrong-count').textContent = wrongList.length ? wrongList.length + ' 个错词' : '暂无错词';
    $('#plan-listen-count').textContent = '听力模式';
    const flowSet = buildFlowQueue();
    const flowCount = $('#plan-flow-count');
    if (flowCount) flowCount.textContent = flowSet.length ? '共 ' + flowSet.length + ' 词' : '词库为空';
    const newRow = $('#plan-new');
    if (newRow) newRow.classList.toggle('is-done', newList.length === 0);
  }

  let syncing = false;
  let syncWarned = false;
  async function flushSync() {
    if (DEMO) { renderToday(); return; } // PREVIEW：不向服务器 POST 日志
    if (syncing) return;
    const q = db.pendingSync || [];
    if (!q.length) { renderToday(); return; }
    syncing = true;
    try {
      while (db.pendingSync.length) {
        const p = db.pendingSync[0];
        let r;
        try {
          r = await fetch('/api/study/log', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'same-origin',
            body: JSON.stringify(p)
          });
        } catch (e) { break; }
        if (r.ok) { db.pendingSync.shift(); save(); }
        else if (r.status === 401) {
          if (!syncWarned) { syncWarned = true; toast('同步需先登录管理后台 /admin.html，登录后会自动补传'); }
          break;
        } else { break; }
      }
    } finally { syncing = false; renderToday(); }
  }

  // ---- 单词进度同步（供 Muse 读取每词 SRS 状态，指导复习）----
  // 只同步学过（seen > 0）的词 + 总体统计；新词全是默认值，不用传。
  // 同步失败（离线 / 401 / 服务器错）只影响云端副本，本地进度永远不受影响，下次再试。
  function collectProgress() {
    const studied = db.words.filter((w) => srsOf(w).seen > 0);
    return {
      updated: new Date().toISOString(),
      total: db.words.length,
      counts: {
        total: db.words.length,
        studied: studied.length,
        mastered: db.words.filter(isMastered).length,
        due: db.words.filter(isDueReview).length,
        fresh: db.words.filter((w) => srsOf(w).seen === 0).length
      },
      stats: db.stats || {},
      // v30：当前批的关卡进度快照随进度一起同步（服务器只多存这一个字段，
      // 词条与 stats 结构不变）；换设备/清缓存后靠它把批次进度接回来。
      batch: cleanBatchProg(db.batchProg),
      // v56：重置队列随进度同步（服务端按 en 取并集，客户端拉取时也并集合并）。
      resetQueue: cleanResetQueue(db.resetQueue),
      // v56：降级为 R-only 的词（服务端原样存，客户端拉取时并集合并）。
      rOnly: (db.rOnly || []).filter((x) => typeof x === 'string').slice(0, 100),
      words: studied.map((w) => {
        const s = srsOf(w);
        return { en: w.en, stage: s.stage, due: s.due, wrong: s.wrong, seen: s.seen, right: s.right, streak: s.streak, last: s.last };
      })
    };
  }
  async function syncProgressNow(manual) {
    if (DEMO) return false; // PREVIEW：不上传进度
    try {
      // v54：先拉后传——上传前把服务器上的批次进度合并进来（同一批取
      // 并集），否则本机一份落后的批次会直接覆盖服务器上更先进的那份。
      await pullProgress();
      const r = await fetch('/api/study/log', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ progressOnly: true, progress: collectProgress(), date: new Date().toISOString() })
      });
      if (r.ok) {
        if (manual) toast('进度已同步到服务器，Muse 可以看到每词状态了');
        pullProgress();
        return true;
      }
      if (r.status === 401 && manual) toast('同步进度需先登录管理后台 /admin.html');
      return false;
    } catch (e) {
      if (manual) toast('同步失败（网络或服务器），本地进度不受影响');
      return false;
    }
  }

  // Page hidden mid-session (switch app / close tab): flush progress so per-word data survives
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' && sess.active) syncProgressNow(false);
  });

  // ---- 从服务器拉取单词进度（手机/电脑双向同步）----
  // 服务器只存一份最新的进度；本机只采纳比本地更新的词（按 last 时间戳，last-write-wins）。
  // 拉取失败（离线 / 401 / 无进度）静默跳过，本地进度永远不受影响。
  // ★ PREVIEW 一次性重置（2026-12-05，用户实测后改定，取代演示批次方案）：
  // 他种子进来的真实进度里词全卡在旧第 7 关（拼写），进预览只能练拼写。首次加载
  // 本版时把演示存档一次性回滚到「从第 1 关开始」：所有词 SRS stage 归 0；
  // 闯关过关状态的两个推导源一并清——dayLog 清空、批次快照的 cleared /
  // streaks 清空（批次成员名单保留，他那一批接着从第 1 关打）。stats
  // 计数一律不动。reset-v2 标记保证只跑一次，之后演示进度正常累积。
  // 若上一版的演示批次已经在他浏览器里跑过（demobatch 标记在），把那批
  // 演示词的批次整个撤掉（batchEns/batchProg 清空），回他自己的词表。
  // 只写演示存档 wordspace.preview.v1，正式进度零影响。
  function applyDemoResetV2() {
    if (!DEMO) return;
    try { if (localStorage.getItem('wordspace.preview.v1.reset-v2')) return; } catch (e) { return; }
    db.words.forEach((w) => { srsOf(w).stage = 0; });
    db.dayLog = [];
    let demoBatchRan = false;
    try { demoBatchRan = !!localStorage.getItem('wordspace.preview.v1.demobatch'); } catch (e) {}
    if (demoBatchRan) {
      db.batchEns = [];
      db.batchProg = null;
    } else if (db.batchProg) {
      db.batchProg.cleared = {};
      db.batchProg.streaks = {};
      db.batchProg.score = { right: 0, wrong: 0, fuzzy: 0 }; // v64
      db.batchProg.updatedAt = Date.now();
    }
    save();
    try { localStorage.setItem('wordspace.preview.v1.reset-v2', '1'); } catch (e) {}
    try { renderLadder(); } catch (e) {}
  }

  async function pullProgress() {
    if (DEMO) {
      // PREVIEW：只读加载真实进度做展示（一次性种子）：服务器进度只 GET 不 POST
      // （上传口子在 syncProgressNow 已被 DEMO 门挡死）；按 last-write-wins 合并
      // 进演示存档，种子过一次就不再拉，避免覆盖演示里的练习。
      try { if (localStorage.getItem('wordspace.preview.v1.seeded')) { applyDemoResetV2(); return false; } } catch (e) { return false; }
    }
    try {
      const r = await fetch('/api/study/progress', { credentials: 'same-origin' });
      if (r.status === 401) { showAdminLoginBanner(); return false; }
      if (!r.ok) return false;
      const j = await r.json();
      const doc = j && j.progress;
      if (!doc || !Array.isArray(doc.words) || !doc.words.length) return false;
      const byKey = new Map(db.words.map((w) => [String(w.en || '').toLowerCase().trim(), w]));
      let changed = 0;
      doc.words.forEach((sw) => {
        if (!sw || typeof sw.en !== 'string') return;
        const lw = byKey.get(String(sw.en).toLowerCase().trim());
        if (!lw) return;
        const ls = srsOf(lw);
        const slast = +sw.last || 0;
        if (slast > (ls.last || 0)) {
          ls.stage = Math.max(0, Math.min(6, +sw.stage || 0));
          ls.due = +sw.due || 0;
          ls.wrong = Math.max(0, +sw.wrong || 0);
          ls.seen = Math.max(0, +sw.seen || 0);
          ls.right = Math.max(0, +sw.right || 0);
          ls.streak = Math.max(0, +sw.streak || 0);
          ls.last = slast;
          changed++;
        }
      });
      const sdoc = doc.stats;
      if (sdoc && sdoc.days) {
        db.stats.days = db.stats.days || {};
        Object.keys(sdoc.days).forEach((k) => {
          const sd = sdoc.days[k] || {};
          const ld = db.stats.days[k];
          if (!ld || (+sd.total || 0) > (+ld.total || 0)) {
            db.stats.days[k] = { total: +sd.total || 0, correct: +sd.correct || 0, count: +sd.count || +sd.total || 0, minutes: +sd.minutes || 0 };
            changed++;
          }
        });
        let tt = 0, tc = 0, tm = 0;
        Object.keys(db.stats.days).forEach((k) => { const d = db.stats.days[k]; tt += +d.total || 0; tc += +d.correct || 0; tm += +d.minutes || 0; });
        if (tt > (db.stats.total || 0)) db.stats.total = tt;
        if (tc > (db.stats.correct || 0)) db.stats.correct = tc;
        if (tm > (db.stats.minutes || 0)) db.stats.minutes = tm;
      }
      // v71：联想画面并集合并——Muse 用 POST /api/study/assoc 写回的
      // 画面只存在服务端 stats.associations，靠这条进本地，复习救援
      // （rescueV68 / assocV67）才看得到。本地没有该词画面时才采纳，
      // 他亲手编的画面永远优先，不被服务端覆盖。
      if (sdoc && sdoc.associations && typeof sdoc.associations === 'object') {
        db.stats.associations = db.stats.associations || {};
        Object.keys(sdoc.associations).forEach((en) => {
          const sv = sdoc.associations[en];
          if (typeof sv === 'string' && sv && !db.stats.associations[en]) {
            db.stats.associations[en] = sv;
            changed++;
          }
        });
      }
      // v30：批次进度快照同步。v54 改：同一批词按进度取并集合并
      // （见 mergeBatchProg），不再纯比时间戳——否则落后的一方因
      // 每答一题刷新 updatedAt，会把先进一方挡回并随后覆盖服务器。
      // 不同批才沿用时间戳口径；采纳/合并后连批次名单一起接过来。
      const sb = cleanBatchProg(doc.batch);
      if (sb) {
        const validEns = new Set(db.words.map((w) => w.en));
        const ens = sb.ens.filter((en) => validEns.has(en));
        if (ens.length) {
          sb.ens = ens;
          for (let k = 1; k <= 7; k++) sb.cleared[k] = (sb.cleared[k] || []).filter((en) => ens.indexOf(en) >= 0);
          const localClean = cleanBatchProg(db.batchProg);
          const merged = localClean ? mergeBatchProg(localClean, sb) : sb;
          const sameBatch = localClean && sameBatchEns(localClean.ens, sb.ens);
          const batchChanged = !localClean
            || JSON.stringify(merged.ens) !== JSON.stringify(localClean.ens)
            || JSON.stringify(merged.cleared) !== JSON.stringify(localClean.cleared)
            || canonStreaks(merged.streaks) !== canonStreaks(localClean.streaks)
            || JSON.stringify(merged.score) !== JSON.stringify(localClean.score); // v64
          if (batchChanged) {
            db.batchProg = merged;
            db.batchEns = merged.ens.slice();
            if (!sameBatch) db.batchDay = studyDayKey();
            changed++;
            try { renderLadder(); } catch (e) {}
          }
          // v54：并集比服务器那份更全（本机有服务器没有的过关词）时，
          // 回传一次让服务器收敛到并集；一次性标志防 pull→sync 循环。
          if (sameBatch && !batchUnionSyncBackFired
              && clearedTotal(merged) > clearedTotal(sb)) {
            batchUnionSyncBackFired = true;
            try { syncProgressNow(false); } catch (e) {}
          }
        }
      }
      // v56：最慢词 Top10（服务端按犹豫毫秒聚合，随进度返回；只展示用）。
      if (j && Array.isArray(j.slowestTop10)) {
        window.__slowestTop10 = j.slowestTop10.filter((x) => x && typeof x.en === 'string').slice(0, 10);
      }
      // v56：R-only 降级名单并集合并。
      if (Array.isArray(doc.rOnly)) {
        const have2 = new Set(db.rOnly || []);
        let roChanged = false;
        doc.rOnly.forEach((en) => {
          if (typeof en === 'string' && !have2.has(en)) { db.rOnly.push(en); have2.add(en); roChanged = true; }
        });
        if (roChanged) changed++;
      }
      // v56：重置队列并集合并（服务端已按 en 取并集；客户端再与本地取并集，
      // 避免先拉后传的窗口里丢掉本地刚加的条目）。
      if (Array.isArray(doc.resetQueue)) {
        const incoming = cleanResetQueue(doc.resetQueue);
        const have = new Set((db.resetQueue || []).map((x) => x.en));
        let rqChanged = false;
        incoming.forEach((it) => {
          if (!have.has(it.en)) { db.resetQueue.push(it); have.add(it.en); rqChanged = true; }
        });
        // v69：已在本地的条目，采纳服务端的锚点排期字段（本地为空时）——
        // 服务端迁移排好的回测日靠这条进本地，否则会被本地旧条目盖掉。
        (db.resetQueue || []).forEach((loc) => {
          const inc = incoming.find((x) => x.en === loc.en);
          if (!inc) return;
          ['anchor_created', 'anchor_tested', 'anchor_passed', 'anchor_fails'].forEach((k) => {
            if (!+loc[k] && +inc[k]) { loc[k] = inc[k]; rqChanged = true; }
          });
          // anchor_test_due 单独处理：0 是「已通过关闭」的合法值，不是缺失——
          // 本地已 passed 时绝不让服务端的旧排期复活；本地未通过且无排期
          // 时才采纳服务端的排期（旧存档迁移靠这条）。
          if (!+loc.anchor_test_due && +inc.anchor_test_due && !+loc.anchor_passed) {
            loc.anchor_test_due = inc.anchor_test_due;
            rqChanged = true;
          }
          if (!loc.anchor && inc.anchor) { loc.anchor = inc.anchor; rqChanged = true; }
        });
        if (rqChanged) changed++;
      }
      // v69：合并完再自愈锚点排期（有锚点无回测日 = 0 的审计靠这步兜底）。
      try { if (ensureAnchorSchedule() > 0) changed++; } catch (e) {}
      if (changed) { save(); renderToday(); try { renderResetQueue(); } catch (e) {} }
      if (DEMO) { try { localStorage.setItem('wordspace.preview.v1.seeded', '1'); } catch (e) {} applyDemoResetV2(); }
      return changed > 0;
    } catch (e) { return false; }
  }

  function renderToday() {
    const words = todayIds().map((id) => byId(id)).filter(Boolean);
    const cnt = $('#today-count');
    if (cnt) cnt.textContent = words.length + ' 词';
    const sub = $('#today-sub');
    if (sub) sub.textContent = words.length
      ? '今天练过的词，随时换种方式复习'
      : '今天还没练词；练完会自动攒到这里';
    const syncText = (db.pendingSync && db.pendingSync.length)
      ? `待同步 ${db.pendingSync.length} 条 · 登录管理后台后自动补传`
      : '无待同步 · 每轮结束自动同步学习日志（可选功能）';
    const sy = $('#today-sync');
    if (sy) sy.textContent = syncText;
    const sy2 = $('#today-page-sync');
    if (sy2) sy2.textContent = syncText;
    const navT = $('#nav-today-count');
    if (navT) navT.textContent = words.length;
    const dirText = (db.settings.dir === 'zh2en') ? '中 → 英' : '英 → 中';
    const td = $('#today-dir');
    if (td) td.textContent = dirText;
    const td2 = $('#today-dir-page');
    if (td2) td2.textContent = dirText;
    try { renderTodayPage(); } catch (e) { console.error('[todaypage]', e); }
    const dl = $('#deferred-list');
    if (!dl) return;
    dl.textContent = '';
    (db.deferred || []).forEach((b, idx) => {
      const n = (b.ids || []).filter((id) => byId(id)).length;
      if (!n) return;
      const row = el('div', 'deferred-row');
      row.appendChild(el('span', null,
        `稍后练 · ${n} 词 · ${MODE_NAMES[b.mode] || b.mode} · ${b.dir === 'zh2en' ? '中→英' : '英→中'}`));
      const go = el('button', 'ghost-button', '继续');
      go.type = 'button';
      go.addEventListener('click', () => {
        const ws = b.ids.map((id) => byId(id)).filter(Boolean);
        db.deferred.splice(idx, 1);
        save();
        startSession(ws, b.mode, b.dir);
      });
      const del = el('button', 'ghost-button danger', '删除');
      del.type = 'button';
      del.addEventListener('click', () => { db.deferred.splice(idx, 1); save(); renderToday(); });
      row.appendChild(go);
      row.appendChild(del);
      dl.appendChild(row);
    });
  }

  function renderTodayPage() {
    const words = todayIds().map((id) => byId(id)).filter(Boolean);
    const pc = $('#today-page-count');
    if (pc) pc.textContent = words.length + ' 词';
    const rows = $('#today-rows');
    if (!rows) return;
    rows.textContent = '';
    words.forEach((w) => {
      const row = el('div', 'today-item');
      const main = el('div', 'today-item-main');
      main.appendChild(el('strong', null, w.en));
      if (w.phonetic) main.appendChild(el('small', null, w.phonetic));
      main.appendChild(el('span', null, w.zh));
      row.appendChild(main);
      const bm = srsOf(w).byMode || {};
      const stat = Object.keys(bm).length
        ? Object.keys(bm).map((k) => `${MODE_NAMES[k] || k}✓${bm[k].right}`).join(' ')
        : '未练';
      row.appendChild(el('span', 'today-item-stat', stat));
      const del = el('button', 'ghost-button danger', '移除');
      del.type = 'button';
      del.addEventListener('click', () => {
        db.today.ids = (db.today.ids || []).filter((id) => id !== w.id);
        save();
        renderToday();
        renderTodayPage();
      });
      row.appendChild(del);
      rows.appendChild(row);
    });
    const empty = $('#today-empty');
    if (empty) empty.hidden = words.length > 0;
  }

  function renderFocusBars() {
    const last7 = lastNDays(7);
    const barsBox = $('#focus-bars');
    if (barsBox) {
      barsBox.textContent = '';
      const max = Math.max(1, ...last7.map((d) => d.count));
      const yl = $('#focus-y');
      if (yl) {
        yl.textContent = '';
        [max, Math.round(max * 0.66), Math.round(max * 0.33), 0].forEach((v) => yl.appendChild(el('span', null, String(v))));
      }
      last7.forEach((d, idx) => {
        const col = el('div', 'bar-col' + (idx === 6 ? ' today' : ''));
        const bar2 = el('i');
        bar2.style.height = clamp((d.count / max) * 100, 2, 100) + '%';
        const lab = el('span', null, String(d.count));
        col.appendChild(bar2);
        col.appendChild(lab);
        barsBox.appendChild(col);
      });
      const xl = $('#focus-x');
      if (xl) {
        xl.textContent = '';
        last7.forEach((d) => xl.appendChild(el('span', d.today ? '今' : WEEK[d.date.getDay()])));
      }
      $('#focus-total').textContent = last7.reduce((s, d) => s + d.count, 0) + ' 词';
    }
  }

  function startOfToday() {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    return d.getTime();
  }

  function lastNDays(n) {
    const out = [];
    const base = new Date();
    base.setHours(0, 0, 0, 0);
    for (let i = n - 1; i >= 0; i--) {
      const d = new Date(base.getTime() - i * DAY);
      const rec = db.stats.days[dayKey(d)] || { total: 0, correct: 0, count: 0 };
      out.push({ date: d, key: dayKey(d), count: rec.count || 0, total: rec.total || 0, correct: rec.correct || 0, today: i === 0 });
    }
    return out;
  }

  /* ------------------------------------------------------------------ *
   * 9. 单词行渲染（概览 / 词库共用）
   * ------------------------------------------------------------------ */
  const selectedWordIds = new Set();
  let currentVisibleWordIds = [];
  let editingWordId = null;

  function updateSelectionControls() {
    const existing = new Set(db.words.map((w) => w.id));
    selectedWordIds.forEach((id) => { if (!existing.has(id)) selectedWordIds.delete(id); });
    const visibleSelected = currentVisibleWordIds.filter((id) => selectedWordIds.has(id)).length;
    const selectVisible = $('#select-visible');
    if (selectVisible) {
      selectVisible.checked = currentVisibleWordIds.length > 0 && visibleSelected === currentVisibleWordIds.length;
      selectVisible.indeterminate = visibleSelected > 0 && visibleSelected < currentVisibleWordIds.length;
      selectVisible.disabled = currentVisibleWordIds.length === 0;
    }
    $$('.word-select[data-word-id]').forEach((box) => {
      box.checked = selectedWordIds.has(box.dataset.wordId);
    });
    const count = $('#selected-count');
    if (count) count.textContent = `已选 ${selectedWordIds.size} 个单词`;
    const remove = $('#delete-selected');
    if (remove) remove.disabled = selectedWordIds.size === 0;
    const clear = $('#clear-selection');
    if (clear) clear.hidden = selectedWordIds.size === 0;
  }

  function rememberSeedDeletion(en) {
    const key = String(en || '').trim().toLowerCase();
    if (!key || !SEED.some((w) => String(w[0]).trim().toLowerCase() === key)) return;
    db.deletedSeeds = db.deletedSeeds || [];
    if (!db.deletedSeeds.includes(key)) db.deletedSeeds.push(key);
  }

  function removeLibraryWords(ids) {
    const removeIds = new Set(ids || []);
    const removed = db.words.filter((w) => removeIds.has(w.id));
    if (!removed.length) return 0;
    removed.forEach((w) => rememberSeedDeletion(w.en));
    db.words = db.words.filter((w) => !removeIds.has(w.id));
    if (db.today && Array.isArray(db.today.ids)) {
      db.today.ids = db.today.ids.filter((id) => !removeIds.has(id));
    }
    db.deferred = (db.deferred || [])
      .map((batch) => Object.assign({}, batch, { ids: batch.ids.filter((id) => !removeIds.has(id)) }))
      .filter((batch) => batch.ids.length > 0);
    removed.forEach((w) => selectedWordIds.delete(w.id));
    save();
    renderLibrary();
    renderOverview();
    renderTodayPage();
    return removed.length;
  }

  function renderRows(container, list, emptyId, opts) {
    if (!container) return;
    container.textContent = '';
    list.forEach((w) => container.appendChild(wordRow(w, opts)));
    const empty = emptyId ? $('#' + emptyId) : null;
    if (empty) empty.hidden = list.length > 0;
  }

  function wordRow(w, opts) {
    const row = el('div', opts && opts.library ? 'word-row library-row' : 'word-row');
    const bmAll = srsOf(w).byMode || {};
    const MN2 = { card: '闪卡', choice: '选择', spell: '拼写', listen: '听音' };
    row.title = Object.keys(bmAll).length
      ? Object.keys(bmAll).map((k) => `${MN2[k] || k} 对 ${bmAll[k].right}`).join(' · ') +
        `｜过关 ${srsOf(w).rounds || 0} 轮`
      : '还没练过';

    if (opts && opts.library) {
      const select = el('input', 'word-select');
      select.type = 'checkbox';
      select.checked = selectedWordIds.has(w.id);
      select.dataset.wordId = w.id;
      select.setAttribute('aria-label', '选择 ' + w.en);
      select.addEventListener('change', () => {
        if (select.checked) selectedWordIds.add(w.id);
        else selectedWordIds.delete(w.id);
        updateSelectionControls();
      });
      row.appendChild(select);
    }

    const main = el('div', 'word-main');
    const snd = el('button', 'sound-button');
    snd.type = 'button';
    snd.setAttribute('aria-label', '朗读 ' + w.en);
    snd.appendChild(icon('M4 10v4h3l4 4V6l-4 4zM16.5 9a4 4 0 0 1 0 6'));
    snd.addEventListener('click', () => speak(w.en, snd));
    main.appendChild(snd);
    main.appendChild(el('strong', null, w.en));
    if (w.phonetic) main.appendChild(el('small', null, w.phonetic));
    row.appendChild(main);

    row.appendChild(el('span', null, w.zh));

    const m = srsOf(w);
    const mastery = el('div', 'mastery');
    const track = el('span');
    const fill = el('i');
    fill.style.width = masteryPct(w) + '%';
    track.appendChild(fill);
    mastery.appendChild(track);
    mastery.appendChild(el('b', null, masteryPct(w) + '%'));
    row.appendChild(mastery);

    const t = el('time');
    if (!m.seen) t.textContent = '未学';
    else if (m.due <= Date.now()) t.textContent = '待复习';
    else {
      const days = Math.ceil((m.due - Date.now()) / DAY);
      t.textContent = days <= 1 ? '明天' : days + ' 天后';
    }
    row.appendChild(t);

    if (opts && opts.library) {
      const actions = el('div', 'word-actions');
      const edit = el('button', 'word-action-button edit', '修改');
      edit.type = 'button';
      edit.setAttribute('aria-label', '修改 ' + w.en);
      edit.addEventListener('click', () => openEditWord(w.id));
      actions.appendChild(edit);

      const del = el('button', 'word-action-button delete', '删除');
      del.type = 'button';
      del.setAttribute('aria-label', '删除 ' + w.en);
      del.addEventListener('click', () => {
        if (!confirm(`确定删除「${w.en}」及其学习进度吗？`)) return;
        if (removeLibraryWords([w.id])) toast('已删除 ' + w.en);
      });
      actions.appendChild(del);
      row.appendChild(actions);
    } else {
      row.appendChild(el('span'));
    }

    const det = el('div', 'word-detail');
    det.hidden = true;
    _rowDetail(w, det);
    row.appendChild(det);
    row.style.cursor = 'pointer';
    row.addEventListener('click', (e) => {
      if (e.target.closest('button,input,label')) return;
      det.hidden = !det.hidden;
      row.classList.toggle('expanded', !det.hidden);
    });
    return row;
  }

  /* ------------------------------------------------------------------ *
   * 10. 词库页
   * ------------------------------------------------------------------ */
  let searchTerm = '';
  let onlyWrong = false;

  const editWordModal = $('#edit-word-modal');
  function openEditWord(id) {
    const w = byId(id);
    if (!w || !editWordModal) return;
    editingWordId = id;
    $('#edit-word-en').value = w.en;
    $('#edit-word-zh').value = w.zh;
    $('#edit-word-phonetic').value = w.phonetic || '';
    editWordModal.classList.add('show');
    editWordModal.setAttribute('aria-hidden', 'false');
    setTimeout(() => $('#edit-word-en').focus(), 100);
  }
  function closeEditWord() {
    if (!editWordModal) return;
    editWordModal.classList.remove('show');
    editWordModal.setAttribute('aria-hidden', 'true');
    editingWordId = null;
  }
  $('#close-edit-word') && $('#close-edit-word').addEventListener('click', closeEditWord);
  editWordModal && editWordModal.addEventListener('click', (e) => {
    if (e.target === editWordModal) closeEditWord();
  });
  $('#edit-word-form') && $('#edit-word-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const w = byId(editingWordId);
    if (!w) return closeEditWord();
    const en = $('#edit-word-en').value.trim();
    const zh = $('#edit-word-zh').value.trim();
    const phonetic = $('#edit-word-phonetic').value.trim();
    if (!en || !zh) return toast('单词和释义不能为空');
    const key = en.toLowerCase();
    if (db.words.some((x) => x.id !== w.id && String(x.en).trim().toLowerCase() === key)) {
      return toast('词库里已有这个单词');
    }
    if (String(w.en).trim().toLowerCase() !== key) rememberSeedDeletion(w.en);
    w.en = en;
    w.zh = zh;
    w.phonetic = phonetic;
    save();
    closeEditWord();
    renderLibrary();
    renderOverview();
    renderTodayPage();
    toast('单词已修改，学习进度已保留');
  });

  function _rowDetail(w, det) {
    // ★ fix2（2026-12-05）：单词本详情先给整套内容——完整释义 + 全部
    //   例句 + 钩子（与闯关讲解面板同规格），练习统计排在后面。
    const info = el('div', 'wd-info');
    info.appendChild(el('div', 'wd-gloss', w.zh));
    if (Array.isArray(w.sentences) && w.sentences.length) {
      info.appendChild(el('div', 'fc-sent-label', '例句'));
      w.sentences.forEach((sx) => {
        const row = el('div', 'fc-sent');
        row.appendChild(el('div', 'fc-sent-en', sx[0]));
        row.appendChild(el('div', 'fc-sent-zh', sx[1]));
        info.appendChild(row);
      });
    }
    if (typeof w.hook === 'string' && w.hook.trim()) {
      info.appendChild(el('div', 'fc-sent-label', '钩子'));
      info.appendChild(el('div', 'fc-hook-text', w.hook.trim()));
    }
    det.appendChild(info);
    const bm = srsOf(w).byMode || {};
    const keys = Object.keys(bm);
    if (!keys.length) { det.appendChild(el('div', null, '还没练过，数据会在这里累积')); return; }
    keys.forEach((k) => {
      const x = bm[k];
      const avg = x.seen ? (x.ms / x.seen / 1000).toFixed(1) : '0';
      const acc = x.seen ? Math.round((x.right / x.seen) * 100) : 0;
      det.appendChild(el('div', null,
        `${MODE_NAMES[k] || k}：正确率 ${acc}% · 平均 ${avg}s`));
    });
    det.appendChild(el('div', null, `过关 ${srsOf(w).rounds || 0} 轮`));
  }

  function renderLibrary() {
    const words = db.words;
    const mastered = words.filter(isMastered).length;
    const pct = words.length ? Math.round((mastered / words.length) * 100) : 0;

    $('#nav-count').textContent = words.length;
    $('#lib-name').textContent = '我的单词';
    $('#lib-desc').textContent = words.length ? '你正在学习的词库' : '还没有单词，先导入一批吧';
    $('#lib-total').textContent = words.length + ' 个词';
    $('#lib-pct').textContent = '已掌握 ' + pct + '%';
    $('#lib-bar').style.width = pct + '%';

    const due = words.filter(isDueReview).length;
    $('#curve-total').textContent = words.length + ' 个词';
    $('#curve-due').textContent = '今日到期 ' + due;
    $('#curve-bar').style.width = (words.length ? Math.round(((words.length - due) / words.length) * 100) : 0) + '%';
    // 记忆曲线分段（互斥，覆盖全部）：新词 / 待复习 / 学习中 / 已掌握
    const nNew = words.filter((w) => srsOf(w).seen === 0).length;
    const nDue = due;
    const nMastered = words.filter((w) => srsOf(w).seen > 0 && srsOf(w).due > Date.now() && isMastered(w)).length;
    const nLearning = Math.max(0, words.length - nNew - nDue - nMastered);
    const setText = (id, v) => { const n = $(id); if (n) n.textContent = v; };
    setText('#curve-stage-new', nNew + ' 新词');
    setText('#curve-stage-learning', nLearning + ' 学习中');
    setText('#curve-stage-due', nDue + ' 待复习');
    setText('#curve-stage-mastered', nMastered + ' 已掌握');
    const pctOf = (n) => (words.length ? Math.round((n / words.length) * 100) : 0);
    const setW = (id, n) => { const n2 = $(id); if (n2) n2.style.width = pctOf(n) + '%'; };
    setW('#curve-seg-new', nNew);
    setW('#curve-seg-learning', nLearning);
    setW('#curve-seg-due', nDue);
    setW('#curve-seg-mastered', nMastered);

    $('#word-table-sub').textContent = '共 ' + words.length + ' 个单词';

    let list = words;
    if (onlyWrong) list = list.filter((w) => srsOf(w).wrong > 0);
    if (searchTerm) {
      const q = searchTerm.toLowerCase();
      list = list.filter((w) => w.en.toLowerCase().includes(q) || w.zh.toLowerCase().includes(q));
    }
    list = list.slice().sort((a, b) => {
      const A = srsOf(a), B = srsOf(b);
      if (A.seen === 0 !== (B.seen === 0)) return A.seen === 0 ? -1 : 1;
      return B.wrong - A.wrong || b.last - a.last;
    });

    currentVisibleWordIds = list.map((w) => w.id);
    renderRows($('#word-rows'), list, 'word-empty', { library: true });
    updateSelectionControls();
    $('#show-wrong').classList.toggle('is-on', onlyWrong);
  }

  $('#word-search') && $('#word-search').addEventListener('input', (e) => {
    searchTerm = e.target.value.trim();
    renderLibrary();
  });
  $('#show-wrong') && $('#show-wrong').addEventListener('click', () => {
    onlyWrong = !onlyWrong;
    renderLibrary();
  });
  $('#select-visible') && $('#select-visible').addEventListener('change', (e) => {
    currentVisibleWordIds.forEach((id) => {
      if (e.target.checked) selectedWordIds.add(id);
      else selectedWordIds.delete(id);
    });
    renderLibrary();
  });
  $('#select-visible-button') && $('#select-visible-button').addEventListener('click', () => {
    currentVisibleWordIds.forEach((id) => selectedWordIds.add(id));
    renderLibrary();
  });
  $('#delete-selected') && $('#delete-selected').addEventListener('click', () => {
    const ids = Array.from(selectedWordIds).filter((id) => db.words.some((w) => w.id === id));
    if (!ids.length) return;
    if (!confirm(`确定删除已选的 ${ids.length} 个单词及其学习进度吗？`)) return;
    const removed = removeLibraryWords(ids);
    if (removed) toast(`已删除 ${removed} 个单词`);
  });
  $('#clear-selection') && $('#clear-selection').addEventListener('click', () => {
    selectedWordIds.clear();
    renderLibrary();
  });
  $('#reset-progress') && $('#reset-progress').addEventListener('click', () => {
    if (!confirm('只清空学习进度，单词全部保留。确定继续？')) return;
    db.words.forEach((w) => { w.srs = blankSrs(); });
    db.stats = { total: 0, correct: 0, minutes: 0, days: {} };
    db.meta.streak = 0;
    db.meta.lastDay = '';
    save();
    renderLibrary();
    renderOverview();
    toast('学习进度已重置');
  });
  $('#clear-all') && $('#clear-all').addEventListener('click', () => {
    if (!confirm('这会删除词库里所有单词，且不可恢复。确定要清空吗？')) return;
    removeLibraryWords(db.words.map((w) => w.id));
    toast('词库已清空');
  });

  /* ------------------------------------------------------------------ *
   * 11. 数据页
   * ------------------------------------------------------------------ */
  function renderStats() {
    const words = db.words;
    const mastered = words.filter(isMastered).length;
    const acc = db.stats.total ? Math.round((db.stats.correct / db.stats.total) * 100) : 0;

    $('#s-total').textContent = db.stats.total;
    $('#s-total').appendChild(el('small', null, ' 题'));
    $('#s-total-note').textContent = '正确 ' + db.stats.correct + ' 题';
    $('#s-words').textContent = words.length;
    $('#s-words').appendChild(el('small', null, ' 个'));
    $('#s-words-note').textContent = '已掌握 ' + mastered + ' 个';
    $('#s-acc').textContent = acc;
    $('#s-acc').appendChild(el('small', null, '%'));
    $('#s-acc-note').textContent = acc >= 90 ? '非常稳，保持住' : acc >= 70 ? '不错，再冲一冲' : acc >= 40 ? '还在爬坡' : (db.stats.total ? '基础阶段，正常' : '答几题后出现');
    $('#s-streak').textContent = Math.max(db.meta.best || 0, db.meta.streak || 0);
    $('#s-streak').appendChild(el('small', null, ' 天'));
    $('#stats-range').textContent = '累计 ' + (db.stats.minutes || 0) + ' 分钟';

    // 14 天正确率折线
    const pts = lastNDays(14);
    const W = 720, H = 270, PAD = 12;
    const coords = pts.map((d, i) => {
      const v = d.total ? d.correct / d.total : null;
      return {
        x: PAD + (i / (pts.length - 1)) * (W - PAD * 2),
        y: v == null ? null : PAD + (1 - v) * (H - PAD * 2 - 14),
        v: v, key: d.key
      };
    });
    const solid = coords.filter((c) => c.y != null);
    const line = $('#acc-line');
    const area = $('#acc-area');
    const dots = $('#acc-dots');
    if (line && area) {
      if (solid.length === 0) {
        line.setAttribute('d', '');
        area.setAttribute('d', '');
      } else if (solid.length === 1) {
        const p = solid[0];
        line.setAttribute('d', `M${p.x - 40},${p.y} L${p.x + 40},${p.y}`);
        area.setAttribute('d', `M${p.x - 40},${p.y} L${p.x + 40},${p.y} L${p.x + 40},${H} L${p.x - 40},${H}Z`);
      } else {
        const d = smoothPath(solid);
        line.setAttribute('d', d);
        area.setAttribute('d', d + ` L${solid[solid.length - 1].x},${H} L${solid[0].x},${H}Z`);
      }
    }
    if (dots) {
      dots.textContent = '';
      const NS = 'http://www.w3.org/2000/svg';
      solid.forEach((c) => {
        const circle = document.createElementNS(NS, 'circle');
        circle.setAttribute('cx', c.x);
        circle.setAttribute('cy', c.y);
        circle.setAttribute('r', 4);
        circle.setAttribute('class', 'acc-dot');
        dots.appendChild(circle);
      });
    }
    const xlab = $('#acc-x');
    if (xlab) {
      xlab.textContent = '';
      pts.forEach((d, i) => {
        if (i % 2 && i !== pts.length - 1) return;
        xlab.appendChild(el('span', null, (d.date.getMonth() + 1) + '/' + d.date.getDate()));
      });
    }

    // 阶段分布
    const slots = new Array(INTERVALS.length).fill(0);
    words.forEach((w) => { slots[clamp(srsOf(w).stage, 0, INTERVALS.length - 1)]++; });
    const box = $('#stage-bars');
    if (box) {
      box.textContent = '';
      const max = Math.max(1, ...slots);
      slots.forEach((n, i) => {
        const row = el('div', 'stage-row');
        row.appendChild(el('span', null, i === 0 ? '第 0 阶段' : '第 ' + i + ' 阶'));
        const track = el('div', 'stage-track');
        const fill = el('i');
        fill.style.width = (n / max) * 100 + '%';
        track.appendChild(fill);
        row.appendChild(track);
        row.appendChild(el('b', null, String(n)));
        box.appendChild(row);
      });
    }

    // 建议
    const advice = $('#advice-list');
    if (advice) {
      advice.textContent = '';
      const due = words.filter(isDueReview).length;
      const wrong = words.filter((w) => srsOf(w).wrong >= 2);
      const tips = [];
      if (!db.stats.total) tips.push(['先开始一轮', '题库里任何一次答题都会点亮这张表，从「今日学习」点开始即可。']);
      if (due > 0) tips.push(['今天有 ' + due + ' 个词到期', '间隔重复的关键是按时复习，拖过一天记忆强度会明显下降。']);
      if (wrong.length) tips.push([wrong.length + ' 个词反复出错', '试试用「听音模式」专项过一遍，声音线索有时比拼写更快唤起记忆。']);
      if (acc < 70 && db.stats.total > 10) tips.push(['正确率偏低', '把练习方向切到「中 → 英」做一轮，回忆比辨认难，但记得更牢。']);
      if (pts.filter((d) => d.count).length >= 5) tips.push(['已经坚持了 ' + pts.filter((d) => d.count).length + ' 天', '保持每天 10 分钟的节奏，比周末突击两小时更有效。']);
      if (!tips.length) tips.push(['状态不错', '继续当前节奏，注意别一次学太多新词，堆到第二天会复习不完。']);
      tips.slice(0, 3).forEach(([b, t]) => {
        const li = el('li');
        li.appendChild(el('b', null, b + '：'));
        li.appendChild(document.createTextNode(t));
        advice.appendChild(li);
      });
    }

    // v56 两级标准统计（元素在 index.html 的 #v56-stats 区；缺失则跳过）。
    try {
      const setT = (id, txt) => { const e = document.getElementById(id); if (e) e.textContent = txt; };
      const studied = words.filter((w) => srsOf(w).seen > 0);
      const rW = studied.filter((w) => tierOf(w) === 'R');
      const pW = studied.filter((w) => tierOf(w) === 'P');
      // 「过关」= 至少通过一次终检（stage>=1，即终检关 adv 推进过一次）。
      const rPass = rW.filter((w) => srsOf(w).stage >= 1).length;
      const pPass = pW.filter((w) => srsOf(w).stage >= 1).length;
      setT('s56-r-pass', rW.length ? Math.round((rPass / rW.length) * 100) + '%（' + rPass + '/' + rW.length + '）' : '—');
      setT('s56-p-pass', pW.length ? Math.round((pPass / pW.length) * 100) + '%（' + pPass + '/' + pW.length + '）' : '—');
      // 方向通过率：今天（dayLog）+ 近期（各词 hist 抽样，上限 40/词）。
      const dirRate = (recs) => {
        const d = { en2zh: { t: 0, c: 0 }, zh2en: { t: 0, c: 0 } };
        recs.forEach((r) => {
          const k = r.dir === 'zh2en' ? 'zh2en' : 'en2zh';
          d[k].t++;
          if (r.ok) d[k].c++;
        });
        return d;
      };
      const todayD = dirRate(db.dayLog || []);
      const histD = dirRate(words.flatMap((w) => (srsOf(w).hist || []).map((h) => ({ dir: h.dir, ok: h.ok }))));
      const fmtD = (d) => (d.t ? Math.round((d.c / d.t) * 100) + '%（' + d.c + '/' + d.t + '）' : '—');
      setT('s56-dir-en2zh', '今日 ' + fmtD(todayD.en2zh) + ' · 近期 ' + fmtD(histD.en2zh));
      setT('s56-dir-zh2en', '今日 ' + fmtD(todayD.zh2en) + ' · 近期 ' + fmtD(histD.zh2en));
      // 每词成本：累计分钟 / 已学词数；每词题数：累计题数 / 已学词数。
      setT('s56-cost', studied.length ? ((db.stats.minutes || 0) / studied.length).toFixed(1) + ' 分钟/词' : '—');
      setT('s56-qpw', studied.length ? (db.stats.total / studied.length).toFixed(1) + ' 题/词' : '—');
      // 重置队列：总数 + 今天可排的（每天最多 5 个）。
      const rq = db.resetQueue || [];
      setT('s56-reset', rq.length + ' 个（今天可排 ' + resetQueueDueToday().length + ' 个）');
      // v69：锚点审计——有锚点未回测数（目标 0）+ 无排期漏数（必须 0）。
      const au69 = anchorAudit();
      setT('s56-anchor', au69.untested + ' 个未回测 / ' + au69.unscheduled + ' 个无排期（已建锚点 ' + au69.anchored + ' 个，今日到期 ' + au69.dueToday + ' 个）');
      // 新词净流入/天：最近 7 天平均（newByDay 汇总）。
      const nbd = db.stats.newByDay || {};
      const keys = Object.keys(nbd).sort().slice(-7);
      const avgIn = keys.length ? (keys.reduce((a, k) => a + (+nbd[k] || 0), 0) / keys.length).toFixed(1) : '—';
      setT('s56-inflow', keys.length ? avgIn + ' 个/天（近 ' + keys.length + ' 天）' : '—');
      // 最慢词 Top10（服务端聚合；本地无数据时显示「暂无」）。
      const slow = window.__slowestTop10 || [];
      const slowEl = document.getElementById('s56-slowest');
      if (slowEl) {
        slowEl.textContent = '';
        if (!slow.length) slowEl.appendChild(el('li', null, '暂无数据（答题后由服务器汇总，犹豫 ≥15 秒的词会列在这里）'));
        else slow.slice(0, 10).forEach((it) => {
          slowEl.appendChild(el('li', null, it.en + ' · 平均 ' + (it.avgMs / 1000).toFixed(1) + 's · 错 ' + (it.wrong || 0) + ' 次 · 阶段 ' + (it.stage || 0)));
        });
      }
    } catch (e) {}
  }

  /** 把折线点转成平滑的 Catmull-Rom → 三次贝塞尔路径 */
  function smoothPath(pts) {
    if (pts.length < 2) return '';
    let d = `M${pts[0].x.toFixed(1)},${pts[0].y.toFixed(1)}`;
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[i - 1] || pts[i];
      const p1 = pts[i];
      const p2 = pts[i + 1];
      const p3 = pts[i + 2] || p2;
      const c1x = p1.x + (p2.x - p0.x) / 6;
      const c1y = p1.y + (p2.y - p0.y) / 6;
      const c2x = p2.x - (p3.x - p1.x) / 6;
      const c2y = p2.y - (p3.y - p1.y) / 6;
      d += ` C${c1x.toFixed(1)},${c1y.toFixed(1)} ${c2x.toFixed(1)},${c2y.toFixed(1)} ${p2.x.toFixed(1)},${p2.y.toFixed(1)}`;
    }
    return d;
  }

  /* ------------------------------------------------------------------ *
   * 12. 学习会话
   * ------------------------------------------------------------------ */
  const sess = {
    active: false,
    queue: [],        // 待答的词 id（可能重复出现）
    pos: 0,
    total: 0,
    mode: 'choice',
    dir: 'en2zh',
    masteredThis: new Set(),
    cells: {},        // v60：进度条格子 id -> 0/1/2（每词两格）
    seenIds: new Set(), // v63：本组已出现过的不同词（顶部「第 x 个词」）
    encSnapPending: {}, // v63：编码快照已延后排队、待第二遍出现的词 id
    needRight: {},    // id -> 本次会话还需连对几次
    asked: 0,
    right: 0,
    wrong: 0,
    once: {},         // id -> 该词本轮已作答
    startedAt: 0,
    locked: false,
    flipped: false,
    stage: 0,
    variant: null,
    _stagePreset: 0,
    _variantPreset: null
  };

  /* ★ v34：连对规则的适用范围——与 grade() 开头的热身分支严格镜像：
   * 只有走到判分路径的模式才有「连对」（拼写且不在 1~4 关热身段；
   * 选择/听音按 v24 口径只算热身、永不判过关，闪卡/造句 required=1 无连对）。
   * 界面上的进度显示、规则说明、连对持久化都以这个判定为准。 */
  function streakRuleApplies() {
    return sess.mode !== 'card' && sess.mode !== 'choice' && sess.mode !== 'listen' && sess.mode !== 'sentence' &&
      !(sess.stage >= 1 && sess.stage <= 4);
  }
  /* ★ v34：连对进度快照定位——只认「当前批」的 batchProg（名单与 db.batchEns
   * 完全一致才采纳，与 ladderCleared 的采纳口径相同）；自由学习（stage=0）
   * 没有批次上下文，返回 null、连对仍只活在本次会话里。 */
  function streakSnapshot() {
    const bp = db.batchProg;
    if (!bp || !(sess.stage >= 1 && sess.stage <= V56_STAGE_COUNT)) return null;
    if (!Array.isArray(db.batchEns) || bp.ens.length !== db.batchEns.length ||
        !bp.ens.every((en) => db.batchEns.indexOf(en) >= 0)) return null;
    return bp;
  }
  /* ★ v34：把当前词的连对数同步进快照（过关/答错清零都删条目）；落盘由
   * grade() 尾部既有的 save() 完成，这里只改内存里的快照并 bump 时间戳。 */
  function persistStreak(w) {
    const bp = streakSnapshot();
    if (!bp || bp.ens.indexOf(w.en) < 0) return;
    bp.streaks = bp.streaks || {};
    const per = bp.streaks[sess.stage] || (bp.streaks[sess.stage] = {});
    const n = sess.needRight[w.id] || 0;
    if (n > 0) per[w.en] = n; else delete per[w.en];
    bp.updatedAt = Date.now();
  }
  /* ★ v34：进入同一批次同一关时，把上次没打完的连对数接回来。 */
  function restoreStreaks() {
    const bp = streakSnapshot();
    if (!bp || !bp.streaks) return;
    const per = bp.streaks[sess.stage];
    if (!per) return;
    const byEn = new Map(db.words.map((x) => [x.en, x]));
    Object.keys(per).forEach((en) => {
      const w = byEn.get(en);
      const n = +per[en] || 0;
      if (w && n > 0) sess.needRight[w.id] = n;
    });
  }

  /* v64 本组对错累计（用户实测 ✓0·✗0 根因）：
   *  1) 编码快照不走 grade()，旧代码从不给 sess.right/wrong 计数；
   *  2) 底部「答对/答错」旧口径是当前单词的终身累计，新词恒为 0；
   *  3) sess 计数每次 startSession 清零，刷新/换关即丢。
   * 修法：计分题（快照/选择/拼写/听音/闪卡/造句判定，编码 6 步不算）
   * 统一在 noteBatchScore 计一次，累计存 db.batchProg.score 随批次快照
   * 落盘同步，startSession 同批恢复；合并取最大值，不丢不重复。 */
  function batchScoreSnapshot() {
    const bp = db.batchProg;
    if (!bp || !Array.isArray(db.batchEns) || !sameBatchEns(bp.ens, db.batchEns)) return null;
    if (!bp.score || typeof bp.score !== 'object') bp.score = { right: 0, wrong: 0, fuzzy: 0 };
    bp.score.fuzzy = Math.max(0, Math.floor(+bp.score.fuzzy || 0)); // v65 旧快照补字段
    return bp;
  }
  function noteBatchScore(ok, isFuzzy) {
    // v65：模糊单独计数，不算答对也不算答错。
    if (isFuzzy) sess.fuzzy = (sess.fuzzy || 0) + 1;
    else if (ok) sess.right = (sess.right || 0) + 1;
    else sess.wrong = (sess.wrong || 0) + 1;
    sess.asked = (sess.asked || 0) + 1;
    if (sess._batchScoreActive) {
      const bp = batchScoreSnapshot();
      if (bp) {
        if (isFuzzy) bp.score.fuzzy = (bp.score.fuzzy || 0) + 1;
        else if (ok) bp.score.right++;
        else bp.score.wrong++;
        bp.updatedAt = Date.now();
      }
    }
    renderStudyScore();
  }
  /* v63 两遍隔开（用户定版）：第一遍答对只记 1 格，第二遍必须隔开再答对
   * 才满格过关——同一词第二次计分出现前至少隔 5 个其他词（队列剩余不足
   * 5 个时隔尽可能多，至少不连续；只剩它一个时无可隔、只能接着答）。
   * 编码 6 步是学习不算计分遍，快照算第二遍（延后排队，见
   * deferEncodeSnapshot）。答错回队列同样走 requeueSpaced。 */
  const SPACED_GAP = 5;
  function spacedInsertIndex(queue, pos, gap) {
    // 插到队尾 = 本组内间隔最大化（第一遍轮完再第二遍）：剩余 ≥5 时
    // 间隔必然 ≥5，剩余不足 5 时间隔 = 剩余数（尽可能多），只剩它一个
    // 时无可隔。固定隔 5 插队会形成波浪且队尾间隔反而缩到 2，不如队尾。
    return queue.length;
  }
  function requeueSpaced(id) {
    const idx = spacedInsertIndex(sess.queue, sess.pos);
    sess.queue.splice(idx, 0, id);
    return idx;
  }
  // 两遍制适用：热身段（选择/听音/1~4 关）+ 拼写连对；闪卡终检/造句一次过不适用。
  function twoPassApplies() {
    return streakRuleApplies() || sess.mode === 'choice' || sess.mode === 'listen' ||
      (sess.stage >= 1 && sess.stage <= 4);
  }

  function startSession(list, mode, dir) {
    const pool = (list && list.length ? list : db.words).filter(Boolean);
    if (!pool.length) {
      toast('词库是空的，先导入一些单词');
      switchView('library');
      openImport();
      return;
    }
    sess.active = true;
    sess.queue = shuffle(pool.map((w) => w.id));
    sess.roundIds = Array.from(new Set(pool.map((w) => w.id)));
    sess.total = sess.queue.length;
    sess.pos = 0;
    sess.mode = mode || db.settings.mode || 'spell';
    sess.dir = dir || db.settings.dir || 'en2zh';
    sess.masteredThis = new Set();
    sess.cells = {};
    sess.seenIds = new Set();       // v63
    sess.encSnapPending = {};       // v63
    sess.encWordId = null;          // v63：新会话编码步骤重置
    sess.needRight = {};
    sess.batchStats = {}; // PREVIEW 结算：本批每词对错计数
    sess.once = {};
    // v64：本组对错累计——队列词全在当前批内（闯关/编码）时从批次快照
    // 恢复，刷新/换关接着累计；自由学习不挂批次，从 0 开始本组计数。
    const bpScore = batchScoreSnapshot();
    sess._batchScoreActive = !!bpScore && pool.every((w) => db.batchEns.indexOf(w.en) >= 0);
    sess.right = sess._batchScoreActive ? (bpScore.score.right || 0) : 0;
    sess.fuzzy = sess._batchScoreActive ? (bpScore.score.fuzzy || 0) : 0;
    sess.wrong = sess._batchScoreActive ? (bpScore.score.wrong || 0) : 0;
    sess.asked = sess.right + sess.fuzzy + sess.wrong;
    sess.startedAt = Date.now();
    sess.locked = false;
    sess.stage = sess._stagePreset || 0;
    sess.variant = sess._variantPreset || null;
    sess._stagePreset = 0;
    sess._variantPreset = null;
    sess.anchorTest = !!sess._anchorTestPreset; // v69：锚点回测会话（锚点全程隐藏）
    sess._anchorTestPreset = null;
    sess.atWordId = null;
    sess.atSub = '';
    restoreStreaks();   // ★ v34：接回同批同关上次未打完的连对进度
    // v60：已连对 1 次的词，进度条先记 1 格（刷新/重进不丢已涨的进度）
    Object.keys(sess.needRight).forEach((id) => { if (sess.needRight[id] > 0) sess.cells[id] = 1; });

    $('#study-result').hidden = true;
    $('#study-card-body').hidden = false;
    $('#study-overlay').classList.add('show');
    $('#study-overlay').setAttribute('aria-hidden', 'false');
    syncModeChips();
    renderCard();
  }

  function closeSession(quick) {
    flow = null;   // 中途退出，先选后默流程作废
    stage2PendingP = null;   // v73：中途退出第 2 关，P 级段不再自动衔接（词仍留在第 2 关队列里）
    // 注意：结算后 sess.active 已被置为 false，这里不能提前 return，否则浮层关不掉
    if (!quick && sess.active && sess.asked > 0) {
      addMinutes((Date.now() - sess.startedAt) / 60000);
    }
    sess.active = false;
    $('#study-overlay').classList.remove('show');
    $('#study-overlay').setAttribute('aria-hidden', 'true');
    if ('speechSynthesis' in window) { try { window.speechSynthesis.cancel(); } catch (e) {} }
    renderOverview();
    renderLibrary();
    try { renderLadder(); } catch (e) {}
    // v30：从关卡里退出就落回选关图（关卡面板），不用自己在首页里找
    if (sess.stage) { const p = $('#ladder-panel'); if (p) { try { p.scrollIntoView({ block: 'start' }); } catch (e) {} } }
    if ($('#view-stats').classList.contains('active')) renderStats();
  }

  const byId = (id) => db.words.find((w) => w.id === id);

  function syncModeChips() {
    // v37 (2026-11-28)：学习浮层工具栏按用户要求只保留手柄/音乐开关，
    //   模式页签、方向切换、发音时机下拉均已删除。模式与方向由关卡/会话决定，
    //   发音时机读 db.settings.tts（缺省 onStart，行为不变）。
    //   此函数保留为空壳，兼容各处旧调用点。
  }

  /* ★ PREVIEW：顶部实时三数字（正确/错误/正确率，学百词斩）+ 三段统计
   *   （本组 x/y · 今日复习 a/b · 阶段 n/7，学扇贝）。今日复习分母 =
   *   今天已答 + 当前剩余到期词；阶段在闯关里显示关号，否则显示 SRS 阶段。 */
  function renderStudyScore() {
    const el = $('#study-score');
    if (!el) return;
    const r = sess.right || 0, f = sess.fuzzy || 0, w = sess.wrong || 0, t = r + f + w;
    el.textContent = '本组答对 ' + r + ' · 模糊 ' + f + ' · 答错 ' + w + (t ? ' · ' + Math.round((r / t) * 100) + '%' : '');
    const hint = $('#study-hint'); // v64/v65：底部同口径当场同步，不等下一张卡
    if (hint) hint.textContent = hint.textContent.replace(/本组答对 \d+ · (?:模糊 \d+ · )?答错 \d+/, '本组答对 ' + r + ' · 模糊 ' + f + ' · 答错 ' + w);
  }
  function updateStudyStats3(passed, total, w) {
    const t = $('#stat-today'), s = $('#stat-stage');
    updatePassCounts(); // v61：双计数与两格进度条同口径
    // 2026-12-07 修正：旧口径 answered/(answered+dueLeft) 分母会随答题变化，用户看不懂；
    // 改为直接显示当前剩余到期词数（标签同步改为「到期剩余」）。
    const dueLeft = db.words.filter(isDueReview).length;
    if (t) t.textContent = String(dueLeft);
    if (s) s.textContent = sess.stage ? (sess.stage + '/6') : ((srsOf(w).stage + 1) + '/7');
  }

  /* v60 进度条两格制（用户方案）：总量 = 本组词数 × 2，每词两格。
   * 连对第 1 次 +1 格，过关再 +1 格；答错连对清零，已加的 1 格扣回。
   * 热身/编码等一次过的关：答对记满 2 格，答错记 1 格（走完半程），
   * 编码关拼对记 1 格、快照答对补满、快照答错扣 1 格。
   * 只改填充计算，本组计数与阶段规则不变。 */
  function setCell(id, v) {
    sess.cells = sess.cells || {};
    sess.cells[id] = Math.max(0, Math.min(2, v));
    updateProgressBar();
  }
  function progressCells() {
    const cells = sess.cells || {};
    let sum = 0;
    Object.keys(cells).forEach((id) => { sum += Math.max(0, Math.min(2, cells[id] || 0)); });
    return sum;
  }
  /* v61 双计数（用户方案）：第一遍 = 已记 ≥1 格的词数（连对第 1 次 /
   * 编码拼对），第二遍 = 已满 2 格过关的词数。直接由 sess.cells 派生，
   * 与两格进度条同口径：答错扣格第一遍同步减，刷新恢复 needRight 后
   * cells 重建（startSession），计数自然恢复、不重复。 */
  function passCounts() {
    const cells = sess.cells || {};
    let first = 0, second = 0;
    Object.keys(cells).forEach((id) => {
      const v = Math.max(0, Math.min(2, cells[id] || 0));
      if (v >= 1) first++;
      if (v >= 2) second++;
    });
    return { first, second, total: sess.total || 0 };
  }
  function updatePassCounts() {
    const c = passCounts();
    // v63 顶部：「第 x/15 个词 · 已过关 y 个」——x 是本组已出现过的不同词数，
    // 不是队列位置（回插的第二遍不重复计数），背编码长步骤时也不会误读成没进度。
    const posEl = $('#study-pos'), posT = $('#study-pos-total'), cl = $('#study-cleared');
    const seenN = sess.seenIds ? sess.seenIds.size : 0;
    if (posEl) posEl.textContent = Math.min(seenN, c.total || seenN);
    if (posT) posT.textContent = c.total;
    if (cl) cl.textContent = c.second;
    const sf = $('#stat-first'), ss = $('#stat-second');
    if (sf) sf.textContent = c.first + '/' + c.total;
    if (ss) ss.textContent = c.second + '/' + c.total;
  }
  function updateProgressBar() {
    updatePassCounts(); // v61：涨/扣格当场同步双计数
    const bar = $('#study-progress-bar');
    if (!bar || !sess.total) return;
    const pct = Math.max(0, Math.min(100, (progressCells() / (sess.total * 2)) * 100));
    bar.style.width = pct + '%';
  }

  function renderCard() {
    if (!sess.active) return;
    const w = byId(sess.queue[sess.pos]);
    if (!w) return finishSession();

    sess.seenIds = sess.seenIds || new Set();
    sess.seenIds.add(w.id); // v63
    sess.locked = false;
    sess.flipped = false;
    sess.revealed = false;
    sess.cardAt = Date.now();
    // v56 犹豫监控：题目出现时刻（与 cardAt 同点）。grade() / emitRecord
    // 用 qShownAt 算犹豫毫秒数，随记录发服务器聚合；不参与计分与阶段推进。
    sess.qShownAt = Date.now();
    sess.log = [];
    sess.awaitingNext = false;
    sess.wrongHold = false;
    sess._infoHold = false;
    setDontKnowLabel('ask');

    // 进度按「已过关词数 / 本轮目标数」算，队尾追加复习词不会让进度条倒退
    const total = sess.total;
    const passed = sess.stage ? Math.min(sess.pos, total) : sess.masteredThis.size;
    updateProgressBar(); // v60 两格制填充 + v61 双计数（第一遍/第二遍）
    updateStudyStats3(passed, total, w);
    renderStudyScore();

    const fb = $('#study-feedback');
    fb.textContent = '';
    fb.className = 'study-feedback';
    // v72：上一词的解析区与独立工具条不带进新卡（解析区只在答后由
    // grade() 填，答前必须为空；工具条每卡重挂，防跨卡残留/重复）。
    const pab72 = $('#post-answer-v72');
    if (pab72) pab72.textContent = '';
    try { document.querySelectorAll('[data-wn-standalone]').forEach((n) => n.remove()); } catch (e) {}

    const wordEl = $('#study-word');
    const phon = $('#study-phonetic');
    const prompt = $('#study-prompt');

    const m = srsOf(w);
    const MN = { card: '闪卡', choice: '选择', spell: '拼写', listen: '听音', sentence: '造句' };
    const modeStats = Object.keys(m.byMode || {})
      .map((k) => `${MN[k] || k}✓${m.byMode[k].right}`).join(' ');
    $('#study-hint').textContent =
      (sess.stage ? '第 ' + sess.stage + ' 关 · ' + STAGES[sess.stage].name + ' · ' : '') +
      `阶段 ${m.stage + 1}/${INTERVALS.length} · 本组答对 ${sess.right || 0} · 模糊 ${sess.fuzzy || 0} · 答错 ${sess.wrong || 0}` +
      (modeStats ? ` · ${modeStats}` : '') +
      (m.due > Date.now() ? ' · 下次复习 ' + new Date(m.due).toLocaleDateString('zh-CN') : ' · 今天到期');
    // ★ v34/v63：两遍进度显形——状态行尾标出本词已过几遍
    if (twoPassApplies()) {
      $('#study-hint').textContent += ' · 已过 ' + Math.min(2, sess.needRight[w.id] || 0) + '/2 遍';
    }
    // v56：重置队列里的词，状态行直接给区分锚点（不用点钩子）。
    // v69：锚点回测会话例外——回测就是考无提示提取，锚点绝不能提前漏。
    // ★ v72 缺陷A修复：锚点内容（错点/词根拆解/「拼写 X → 中文」）全是
    //   含义信息，答题前拼进状态行等于把答案写在题面上（用户 2026-12-16
    //   实测 abstract：卡还没答，状态行已给出「→ 抽象的」）。答前一律
    //   不再拼；答错 / 点「不会」后由 showPostAnswerV72 把它放进解析区，
    //   且降为次要信息、排在「画面」之后。
    // ★ v34：规则一句话说明——只在适用连对规则的关出现，固定小字一行
    const ruleEl = $('#study-rule');
    if (ruleEl) {
      const ruleOn = twoPassApplies();
      ruleEl.hidden = !ruleOn;
      if (ruleOn) ruleEl.textContent = '本关规则：每个词要隔开答对 2 遍才算过关（第二遍至少隔 5 个词），答错清零重来。';
    }
    // ★ PREVIEW 连对圆点（学不背单词）：单词正下方 2 个小圆点，亮几个=已连对几次
    const dotsEl = $('#streak-dots');
    if (dotsEl) {
      if (twoPassApplies()) {
        const n = Math.min(2, sess.needRight[w.id] || 0);
        dotsEl.textContent = '';
        dotsEl.appendChild(el('span', 'streak-dot' + (n >= 1 ? ' on' : ''), '●'));
        dotsEl.appendChild(el('span', 'streak-dot' + (n >= 2 ? ' on' : ''), '●'));
        dotsEl.hidden = false;
      } else dotsEl.hidden = true;
    }

    if (sess.stage === 6 && sess.variant === 'listenSpell') renderListenSpell(w, wordEl, phon, prompt);
    else switch (sess.mode) {
      case 'spell': renderSpell(w, wordEl, phon, prompt); break;
      case 'listen': renderListen(w, wordEl, phon, prompt); break;
      case 'card': renderFlash(w, wordEl, phon, prompt); break;
      case 'sentence': renderSentence(w, wordEl, phon, prompt); break;
      case 'encode': renderEncode(w, wordEl, phon, prompt); break;
      case 'anchortest': renderAnchorTest(w, wordEl, phon, prompt); break;
      default: renderChoice(w, wordEl, phon, prompt);
    }
    // Hook reveal for quiz modes (choice/spell/listen): tap to show, recall first.
    // Flashcard mode has its own hook area, so skip it there.
    if (sess.mode !== 'card' && sess.mode !== 'anchortest' && w.hook) {
      const area = $('#answer-area');
      if (area) {
        const box = el('div', 'quiz-hook');
        box.style.cssText = 'margin-top:12px;text-align:center;';
        const btn = el('button', 'quiz-hook-btn', '看钩子');
        btn.type = 'button';
        btn.style.cssText = 'font-size:13px;padding:4px 14px;border-radius:999px;border:1px dashed #b8a24a;background:transparent;color:inherit;cursor:pointer;';
        btn.addEventListener('click', () => {
          box.textContent = '';
          const t = el('div', 'quiz-hook-text', '钩子：' + w.hook);
          t.style.cssText = 'font-size:14px;line-height:1.5;';
          box.appendChild(t);
        });
        box.appendChild(btn);
        area.appendChild(box);
      }
    }
    // v71：「老记不住」徽章贴在单词旁 + 卡片底部标记/留言工具条。
    // 编码模式的工具条只内嵌在第 4 步（见 renderEncode），这里只补徽章；
    // 锚点回测不漏题，徽章和工具条都不加。
    if (sess.mode !== 'anchortest') {
      try {
        if (isStubbornV71(w.en) && wordEl && wordEl.parentNode) {
          wordEl.parentNode.insertBefore(stubbornBadgeV71(w.en), wordEl.nextSibling);
        }
        if (sess.mode !== 'encode' && sess.mode !== 'card') {
          // v72：不再往 #answer-area 尾部追加——它是 flex 行容器，工具条
          // 作 flex 子项会被挤出可视区（v71 上线后认读卡上实测看不见）。
          // 改挂到 #study-feedback 之后（普通块流、答题区正下方）并打
          // data-wn-standalone 标记，下一张卡渲染时统一清掉防残留；
          // card 模式由 renderFlash 自己挂进 holder，这里跳过防重复。
          const tools72 = wordToolsV71(w);
          tools72.setAttribute('data-wn-standalone', '1');
          const fb72 = $('#study-feedback');
          if (fb72 && fb72.parentNode) fb72.parentNode.insertBefore(tools72, fb72.nextSibling);
          else { const area72 = $('#answer-area'); if (area72) area72.appendChild(tools72); }
        }
      } catch (e) {}
    }
    // ★ 2026-10-19 phone-d：按设置决定"出现时是否自动发音"
    //   听音模式自己会播（2214 行），这里跳过，避免播两遍
    if (ttsWhen('onStart') && sess.mode !== 'listen' && sess.variant !== 'listenSpell' && !pronGated()) {
      speakAuto(w.en, $('#big-sound'));
    }
    // ★ 2026-12-05 用户定版：第 1 关题目出现时固定先播一遍英文读音
    //   （关卡策略，不看 tts 设置、不受发音门控影响；上面的设置逻辑对
    //   这关本就被 pronGated 压住，不会叠播）。第 2 关是汉→英题，开头
    //   播读音等于直接报答案，用户明确纠正：绝对不播，只在答完后播。
    if (sess.stage === 1) {
      speak(w.en, $('#big-sound'));
    }
    refreshSoundBtn();
  }

  function setHead(wordEl, phon, text, phonetic, hint, isZh) {
    wordEl.textContent = text;
    wordEl.classList.toggle('zh', !!isZh);
    phon.textContent = phonetic || '';
    // ★ 修复（2026-10-19 phone-d）：
    //   旧代码写成 hint.textContent = hint —— 把「字符串」当 DOM 元素用，
    //   必然抛 TypeError: Cannot create property 'textContent' on string
    //   → 导致 renderChoice/renderSpell/renderListen/renderFlash 全部中断，
    //     表现为「只有单词，没有选项/输入框」= 用户说的"虚假功能"。
    const promptEl = $('#study-prompt');
    if (promptEl) promptEl.textContent = hint || '';
  }

  /* ---- v40（2026-11-29 用户要求）：选择题干扰项改「易混优先」 ----
   * 旧版从全词库随机抽干扰项，用户靠「只认识其中一个」就能排除。
   * 新版给每个候选词打分，优先选真正容易混的：拼写相近（公共前缀饱和计分
   * + Damerau 编辑距离 + 长度相近）、同词性、中文主释义汉字重叠（义近）、
   * 本批/最近见过（熟脸干扰）。平局按 (目标词|候选词) 哈希打破——同一道题
   * 重渲染不换选项。性能：元数据（小写/词性/释义字集）按 db.words 懒构建
   * 缓存；便宜特征先全量粗排，编辑距离只对「粗排前 120 ∪ 前缀≥2 的词」
   * 精算；释义字集按文档频率剔除「的」等高频虚字，避免同词性平局洪流。 */
  function posTags(zh) {
    const m = String(zh || '').match(/^((?:[a-z]+\.)(?:\/[a-z]+\.)*)/i);
    if (!m) return new Set();
    const tags = new Set();
    m[1].split('/').forEach((t) => {
      const x = t.replace(/\./g, '').toLowerCase();
      if (!x) return;
      tags.add(x);
      if (x === 'vt' || x === 'vi') tags.add('v');   // vt/vi 与 v 视为同族
    });
    return tags;
  }
  function glossCharSet(zh) {
    const s = new Set();
    const g = primaryGloss(zh);
    for (const ch of g) if (/[一-鿿]/.test(ch)) s.add(ch);
    return s;
  }
  /* 释义字集去掉「的」这类高频虚字：在超过 15% 词条主释义里出现的汉字
   * 没有区分度（几乎每个形容词释义都带「的」），留着会把同词性词全冲成
   * 平局、把形近词挤出精算名单。构建元数据时按文档频率统一剔除。 */
  function dropCommonGlossChars(metas) {
    const df = new Map();
    for (const m of metas) for (const ch of m.gloss) df.set(ch, (df.get(ch) || 0) + 1);
    const limit = metas.length * 0.15;
    const common = new Set();
    for (const [ch, n] of df) if (n > limit) common.add(ch);
    if (!common.size) return;
    for (const m of metas) for (const ch of common) m.gloss.delete(ch);
  }
  function damerau(a, b) {   // optimal string alignment：相邻换位算 1 次编辑
    const m = a.length, n = b.length;
    if (!m) return n;
    if (!n) return m;
    let prev2 = null, prev = [], cur = [];
    for (let j = 0; j <= n; j++) prev[j] = j;
    for (let i = 1; i <= m; i++) {
      cur[0] = i;
      for (let j = 1; j <= n; j++) {
        const cost = a[i - 1] === b[j - 1] ? 0 : 1;
        let v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
        if (prev2 && i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
          v = Math.min(v, prev2[j - 2] + 1);
        }
        cur[j] = v;
      }
      prev2 = prev; prev = cur; cur = [];
    }
    return prev[n];
  }
  let _confSrc = null, _confLen = -1, _confMeta = null;
  function confMeta() {
    if (_confMeta && _confSrc === db.words && _confLen === db.words.length) return _confMeta;
    _confMeta = db.words.map((w) => ({
      w, lower: String(w.en || '').toLowerCase(),
      pos: posTags(w.zh), gloss: glossCharSet(w.zh)
    }));
    dropCommonGlossChars(_confMeta);
    _confSrc = db.words; _confLen = db.words.length;
    return _confMeta;
  }
  function confHash(s) {
    let h = 0;
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
    return Math.abs(h % 997);
  }
  const confPickCache = new Map();
  /* 返回除目标词外全词库按「易混度」从高到低的计分排序（{c,s,p,tie,posHit} 数组）。
   * 同分/零分段的次序由哈希决定，等同随机但稳定，天然充当旧版的随机填充。
   * ★ v41：计分排序独立成 rankConfusables，pickConfusables 退回成取词对象的
   *   薄封装；renderChoice 改走 pickDistractorSet 做「2 易混 + 1 锚点」分带取项。 */
  function rankConfusables(w) {
    const cacheKey = w.id + '|' + sess.pos + '|' + (sess.queue ? sess.queue.length : 0);
    if (confPickCache.has(cacheKey)) return confPickCache.get(cacheKey);
    const metas = confMeta();
    let tm = null;
    for (const m of metas) if (m.w === w) { tm = m; break; }
    if (!tm) tm = { w, lower: String(w.en || '').toLowerCase(), pos: posTags(w.zh), gloss: glossCharSet(w.zh) };
    const batchIds = new Set(sess.queue || []);
    const batchEns = new Set((db.batchEns || []).map((e) => String(e).toLowerCase()));
    const recentEns = new Set((sess.log || []).map((x) => String(x.en || '').toLowerCase()));
    const scored = [];
    for (const c of metas) {
      if (c.w === w || c.w.id === w.id) continue;
      const a = tm.lower, b = c.lower;
      let s = 0;
      let p = 0;
      while (p < a.length && p < b.length && a[p] === b[p]) p++;
      if (p >= 2) s += 14; else if (p === 1) s += 5;
      const dl = Math.abs(a.length - b.length);
      if (dl === 0) s += 8; else if (dl === 1) s += 6; else if (dl === 2) s += 2; else if (dl >= 4) s -= 4;
      let posHit = false;
      for (const t of tm.pos) if (c.pos.has(t)) { posHit = true; break; }
      if (posHit) s += 30;
      // 形近簇加成：同开头（≥2 字母）+ 同词性 + 长度差 ≤1 —— 学习者真正
      // 会认混的组合（如 approach/apology 这类编辑距离不近、但同簇的词）
      if (p >= 2 && posHit && dl <= 1) s += 10;
      let shared = 0;
      for (const ch of tm.gloss) if (c.gloss.has(ch)) shared++;
      if (shared) s += Math.min(shared, 4) * 4;
      if (batchIds.has(c.w.id) || batchEns.has(b)) s += 13;
      if (recentEns.has(b)) s += 9;
      scored.push({ c, s, p, tie: confHash(a + '|' + b), posHit });
    }
    scored.sort((x, y) => (y.s - x.s) || (x.tie - y.tie));
    /* 精算名单：粗排前 120 ∪ 所有与目标词共享 ≥2 字母前缀的词——后者是
     * 形近词的主力（quite 这类词性不合、释义不沾的词粗分不高，靠名额
     * 兜底才不会被同词性的平局洪流挤出精算）。 */
    const head = scored.slice(0, 120);
    const inHead = new Set(head);
    for (const it of scored) if (it.p >= 2 && !inHead.has(it)) head.push(it);
    for (const it of head) {
      if (Math.abs(tm.lower.length - it.c.lower.length) > 5) continue;
      const d = damerau(tm.lower, it.c.lower);
      /* 编辑距离按相对相似度计分（sim = 1 - d/maxLen，sim² 放大近似词）：
       * 绝对距离会误伤短词——5 字母词改 3 个字母（upset 之于 quiet）根本
       * 不形近，不该拿大分；sim < 0.5 一律不给分。 */
      const sim = 1 - d / Math.max(tm.lower.length, it.c.lower.length);
      if (sim >= 0.5) it.s += Math.round(45 * sim * sim);
    }
    scored.sort((x, y) => (y.s - x.s) || (x.tie - y.tie));
    if (confPickCache.size > 300) confPickCache.clear();
    confPickCache.set(cacheKey, scored);
    return scored;
  }
  /* v40 契约保留：只取词对象的全排序（兜底/对照用；renderChoice 已改走下面的分带取项）。 */
  function pickConfusables(w) {
    return rankConfusables(w).map((it) => it.c.w);
  }

  /* ★ v41（2026-11-30，四席面板裁定 + 用户拍板）：干扰项由「前 3 名全易混」
   * 改为「2 易混 + 1 锚点」——
   * 易混槽 ×2：按计分自上而下取 2 个；第 4 关（汉→英，sess.dir==='zh2en'）
   *   更严：先只从高带（s ≥ CONF_HIGH，即 v40 实测的「强易混」门槛）取，
   *   高带凑不满 2 个才向下顺延补齐。第 3 关（英→汉）沿用 v40 的顺延取法。
   * 锚点槽 ×1：从计分排名中段（40%–60%）取一个「一眼能排」的词——同词性
   *   优先，且硬性要求不与目标词共享 ≥2 字母前缀（形近就不配当锚点）；
   *   中段取不到合法项时，回退到排名靠前处（易混带下方）最近的合法候选。
   * 返回 [{word, kind}]（kind: 'conf' | 'anchor'），已按选项文本去重、
   * 不含目标词；不足 3 个时由 renderChoice 的既有 SEED 兜底补齐。 */
  const CONF_HIGH = 40;
  function pickDistractorSet(w) {
    const zhToEn = sess.dir === 'zh2en';
    const key = (x) => (zhToEn ? x.en : x.zh);
    const correct = zhToEn ? w.en : w.zh;
    const ranked = rankConfusables(w);
    const N = ranked.length;
    const seen = new Set([String(correct).toLowerCase()]);
    const used = new Set();
    const picks = [];
    const tryTake = (i, kind) => {
      if (used.has(i)) return false;
      const k = key(ranked[i].c.w);
      if (!k || seen.has(String(k).toLowerCase())) return false;
      seen.add(String(k).toLowerCase());
      used.add(i);
      picks.push({ word: ranked[i].c.w, kind });
      return true;
    };
    // 易混槽 ×2
    if (zhToEn) {
      for (let i = 0; i < N && picks.length < 2; i++) {
        if (ranked[i].s < CONF_HIGH) break;
        tryTake(i, 'conf');
      }
      for (let i = 0; i < N && picks.length < 2; i++) tryTake(i, 'conf');
    } else {
      for (let i = 0; i < N && picks.length < 2; i++) tryTake(i, 'conf');
    }
    // 锚点槽 ×1：中段 40%–60%，同词性优先，p<2 是硬条件
    let anchored = false;
    const lo = Math.floor(N * 0.4), hi = Math.ceil(N * 0.6);
    for (const wantPos of [true, false]) {
      if (anchored) break;
      for (let i = lo; i < hi && i < N; i++) {
        const it = ranked[i];
        if (it.p >= 2) continue;
        if (wantPos && !it.posHit) continue;
        if (tryTake(i, 'anchor')) { anchored = true; break; }
      }
    }
    if (!anchored) {
      for (let i = 2; i < N; i++) {
        if (ranked[i].p >= 2) continue;
        if (tryTake(i, 'anchor')) { anchored = true; break; }
      }
    }
    // 仍不足（词库极小等）：按排名顺延补齐，记为易混槽
    for (let i = 0; i < N && picks.length < 3; i++) tryTake(i, 'conf');
    return picks;
  }

  /* ---- 选择模式 ---- */
  function renderChoice(w, wordEl, phon, prompt) {
    const zhToEn = sess.dir === 'zh2en';
    setHead(wordEl, phon, zhToEn ? w.zh : w.en, zhToEn ? '' : w.phonetic,
      zhToEn ? '选出对应的英文单词' : '选出正确的中文释义', zhToEn);

    const correct = zhToEn ? w.en : w.zh;
    const key = (x) => (zhToEn ? x.en : x.zh);
    const seen = new Set([correct.toLowerCase()]);
    const pickObjs = [];
    const kindOf = new Map();
    const collect = (list) => {
      for (const x of list) {
        if (pickObjs.length >= 3) return;
        const k = key(x);
        if (!k || seen.has(k.toLowerCase())) continue;
        seen.add(k.toLowerCase());
        pickObjs.push(x);
      }
    };
    // ★ v41：干扰项改「2 易混 + 1 锚点」分带取项（见 pickDistractorSet），
    //   保留词对象以便选错时讲清「你选的那项到底是谁」；每项的构成（易混/
    //   锚点）记在 kindOf 里，出题后随答题记录带出（dk 字段），供晚间验收
    //   区分他的错是错在难混项还是连锚点都没排掉。
    for (const d of pickDistractorSet(w)) {
      if (pickObjs.length >= 3) break;
      const k = key(d.word);
      if (!k || seen.has(k.toLowerCase())) continue;
      seen.add(k.toLowerCase());
      pickObjs.push(d.word);
      kindOf.set(d.word, d.kind);
    }
    // 词库太小时从内置词借干扰项，而不是像旧版塞 "—" 占位
    if (pickObjs.length < 3) {
      collect(shuffle(SEED.map((s) => ({ en: s[0], zh: s[1] }))));
    }
    const picks = pickObjs.map(key);

    const area = $('#answer-area');
    area.textContent = '';
    area.className = 'answer-area';
    const wrap = el('div', 'choice-list');
    const opts = shuffle([{ word: w, text: correct }].concat(pickObjs.map((x) => ({ word: x, text: key(x) }))));
    // v41：干扰项构成按「展示顺序（去掉正确项）」挂到会话上，emitRecord 写
    //   本题记录时附 dk 字段（仅 en/stage/dir 全对上才附，附后即清，不串题）。
    sess.pendingDk = {
      en: w.en, stage: sess.stage || 0, dir: sess.dir,
      kinds: opts.filter((o) => o.word !== w).map((o) => kindOf.get(o.word) || 'conf')
    };
    opts.forEach((opt, i) => {
      const text = opt.text;
      const b = el('button', 'choice-btn', text);
      b.type = 'button';
      b.dataset.key = String(i + 1);
      b.addEventListener('click', () => {
        if (sess.locked) return;
        sess.locked = true;
        sess.revealed = true;
        const ok = text === correct;
        b.classList.add(ok ? 'right' : 'wrong');
        if (!ok) {
          $$('.choice-btn').forEach((x) => {
            if (x.textContent === correct) x.classList.add('right');
            else if (x !== b) x.classList.add('dim');
          });
          // ★ 2026-11-21 用户要求：选错不许急着跳下一词——停住，把答案、释义、
          //   钩子、例句讲清楚，等用户点「继续」（或按 Enter / 空格 / 手柄 A）再走。
          //   判分仍只在这一刻记一次：grade 照常调用一次（ok=false，记录与旧版
          //   完全一致），只是 hold=true 关掉自动推进，并借用「不会」看答案的
          //   awaitingNext 机制走同一条继续路径（按钮、Enter、手柄 A 都已接好）。
          //   选项在这一刻已被 sess.locked 锁住，再点任何选项都不会有反应。
          sess.awaitingNext = true;
          sess.wrongHold = true;
          setDontKnowLabel('next');
          grade(w, false, null, correct, true);
          showWrongFeedback(w, correct, opt.word);
          return;
        }
        if (ok) showCorrectInfo(w);
        grade(w, ok, ok ? b : null);
      });
      wrap.appendChild(b);
    });

    if (!picks.length) {
      // 词库太小：直接提示，而不是像旧版那样塞 "—" 占位
      fbInfo('词库只有 1 个词，选项模式无从出题 —— 切到「拼写」或「闪卡」试试。');
    }
    area.appendChild(wrap);
  }

  /* ★ 2026-12-05 辨析表：选词题最容易混的词对。名单来自他真实答错记录
   *   （选词题答错的词 × 出题易混排名的头号干扰词）+ 今日截图实证的一对。
   *   key = 两词小写后排序、用 | 拼接，正反方向共用一条。答错反馈里在
   *   「你选的 X 意思是…」之后显示，讲清两词到底差在哪。 */
  const CONFUSE_PAIRS = {
    'accurate|adequate': 'accurate 管对不对——数据、答案分毫不差；adequate 管够不够——量正好满足需要，跟准不准无关。记：accurate 对答案，adequate 对分量。',
    'adequate|advisable': '都沾「适当的」：adequate 是分量正好够用（adequate food 够吃的饭）；advisable 是做法明智、值得这么干（it is advisable to… 最好……）。一个管量，一个管该不该。',
    'adequate|sufficient': '意思最近的一对：sufficient 偏正式，强调充分、够得有余；adequate 只求刚好达标、够用就行，甚至有点「勉强够」。另外 adequate 还多一义「适当的」，sufficient 没有。',
    'applicable|appropriate': 'appropriate 管场合对不对——穿着、言行合不合时宜；applicable 管规则能不能套用——这条规定适不适用于你（applicable to）。一个管得体，一个管适用范围。',
    'approach|approval': '长得像、意思不搭界：approach 是接近、方法（a new approach 新方法）；approval 是点头同意、批准（get approval 拿到批准）。记切口：approach 里藏着 reach（够过去），approval 的核心是「被认可」。',
    'appropriate|approximate': '拼写只差中间几个字母：approximate 是大约的、近似的（approximate number 约数），管数量；appropriate 是合适的、恰当的，跟 proper（恰当）同根，管场合。',
    'behalf|benefit': 'behalf 只活在 on behalf of 里，意思是代表、为了某人的利益；benefit 才是好处本身、受益。看到 on … of 的固定搭配是 behalf，单独说「有好处」是 benefit。',
    'effective|efficient': '经典一对：effective 看结果——有没有效（an effective drug 药真管用）；efficient 看过程——快不快、费不费力（an efficient worker 干活利索）。一个管疗效，一个管效率。',
    'efficient|sufficient': 'efficient 是干得快、省时省力（高效的）；sufficient 是量够、足够（充分的）。一个形容速度和省力，一个形容分量够不够，别把「高效」认成「充分」。',
    'essential|potential': '词尾都 -tial，最容易看串：essential 是现在就必不可少（essential supplies 必需品）；potential 是将来可能有、还没发挥出来的（potential risk 潜在风险）。一个「没它不行」，一个「以后可能」。',
    'evidence|evident': '同根 vid＝看：evidence 是名词，看得见的证据、迹象；evident 是形容词，明显的、显然的。词尾 -ce 是名词、-t 是形容词，跟 silence / silent 一个套路。',
    'evidence|proof': '都译「证据」，分量不同：evidence 是摆出来的线索、材料（呈堂的证物、迹象）；proof 是能定案的证明、铁证（数学证明也用 proof）。evidence 是素材，proof 是结论级。',
    'generate|generator': '同根不同词性：generate 是动词，产生、生成（generate electricity 发电）；generator 是名词，那台干活的机器——发电机、产生器。-or 结尾多半是人或机器。',
    'noticeable|obvious': '都译「明显的」：noticeable 偏看得见——容易被注意到（a noticeable change 看得出来的变化）；obvious 偏不用想——明摆着、一看就懂（an obvious mistake 一眼就错的错误）。',
    'obscure|obvious': '拼写像、意思正相反：obvious 是摆在明处、明显的；obscure 是藏在暗处、模糊难懂的，还指生僻无名的。记：obscure ≈ 暗的、糊的，跟 obvious 恰好对着干。',
    'precious|previous': '形近王：previous 是先前的、以前的（pre＝在前，时间排在前面）；precious 是宝贵的、珍贵的（跟 price 同根，值钱）。一个管时间在前，一个管价值高。',
    'reduce|refuse': 're- 词堆里最易混：reduce 是减少、降低（reduce speed 减速），-duce 是往回拉、变小；refuse 是拒绝、谢绝（refuse to do 拒绝做某事）。一个对数量，一个对人。',
    'research|resource': 'research 是研究、调查（名词动词都行）；resource 是资源——能反复回去取用的源头（re＋source）。一个是去查，一个是去取。',
    'reserve|resource': 'reserve 是留出来的那一份：储备、预订、保留（reserve a seat 订座）；resource 是资源的统称（natural resources 自然资源）。reserve 重「先留着」，resource 是总量概念。',
    'tendency|trend': '都表倾向、趋势：trend 偏外面看得见的大势、走向（market trend 市场走势）；tendency 偏内在的习性、动不动就……（a tendency to forget 容易忘事的倾向）。trend 在外，tendency 在内。'
  };

  /* ---- 选错后的讲解区：停住不跳，讲完等用户点「继续」 ---- */
  /* ★ PREVIEW 反馈面板固定顺序（学墨墨）：正确答案（大字+音标+自动发音）
   *   → 你选错的意思 → 辨析（CONFUSE_PAIRS 保留）→ 释义 → 例句 → 钩子；
   *   内容包在 .wrong-fb-body 里内部滚动，「继续」按钮贴面板底部常驻。
   *   发音：第 3 关 grade() 里已播答后音，这里不再播（防叠播）；其余关在这里补播。 */
  /* 例句里把目标词主色加粗高亮（学墨墨/扇贝）；找不到精确匹配时原样显示 */
  function appendHighlighted(container, text, word) {
    const esc = String(word || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (!esc) { container.appendChild(document.createTextNode(text)); return; }
    const re = new RegExp(esc, 'gi');
    let last = 0, m;
    while ((m = re.exec(text)) !== null) {
      if (m.index > last) container.appendChild(document.createTextNode(text.slice(last, m.index)));
      container.appendChild(el('b', 'ex-hl', m[0]));
      last = m.index + m[0].length;
      if (!m[0].length) re.lastIndex++;
    }
    if (last < text.length) container.appendChild(document.createTextNode(text.slice(last)));
  }

  function showWrongFeedback(w, correct, pickedWord) {
    const area = $('#answer-area');
    if (!area) return;
    try { if (sess.stage !== 3) speak(w.en); } catch (e) {}
    const box = el('div', 'wrong-feedback');
    box.style.cssText = 'margin-top:14px;padding:12px 14px;border:1px solid rgba(220,120,120,.6);border-radius:12px;text-align:left;line-height:1.65;font-size:15px;';
    const body = el('div', 'wrong-fb-body');
    // (1) 正确答案：大字 + 音标
    const head = el('div', 'wrong-fb-answer', '✗ 选错了，正确答案：' + correct);
    body.appendChild(head);
    // (2) 你选错的那一项是什么意思
    if (pickedWord && pickedWord.en && pickedWord.zh) {
      let pickLine = '';
      if (sess.dir === 'zh2en') {
        const g = primaryGloss(pickedWord.zh);
        if (g) pickLine = '你选的 ' + pickedWord.en + ' 意思是『' + g + '』';
      } else {
        const g = primaryGloss(pickedWord.zh) || pickedWord.zh;
        if (g) pickLine = '你选的『' + g + '』是 ' + pickedWord.en + (pickedWord.phonetic ? ' ' + pickedWord.phonetic : '') + ' 的意思';
      }
      if (pickLine) {
        const pl = el('div', 'wrong-fb-picked', pickLine);
        pl.style.cssText = 'opacity:.75;font-size:14px;';
        body.appendChild(pl);
      }
    }
    // (3) 辨析：所选词和正确词到底差在哪（有现成辨析就显示，否则摆误选词的钩子）
    if (pickedWord && pickedWord.en) {
      const pairKey = [String(w.en).toLowerCase(), String(pickedWord.en).toLowerCase()].sort().join('|');
      const note = CONFUSE_PAIRS[pairKey];
      if (note) {
        body.appendChild(el('div', 'wrong-fb-confuse', '辨析：' + note));
      } else if (typeof pickedWord.hook === 'string' && pickedWord.hook.trim()) {
        body.appendChild(el('div', 'wrong-fb-pickedhook',
          '你选的 ' + pickedWord.en + ' 的钩子：' + pickedWord.hook.trim()));
      }
    }
    // (4) 释义（中译英题头已是中文释义，这里改给英文+音标，避免重复）
    const glossLine = sess.dir === 'zh2en'
      ? ('英文：' + w.en + (w.phonetic ? '  ' + w.phonetic : ''))
      : ((w.phonetic ? w.phonetic + '  ' : '') + '释义：' + w.zh);
    body.appendChild(el('div', 'wrong-fb-gloss', glossLine));
    // (5) 例句：全部例句逐条列（英 + 中），目标词高亮
    if (Array.isArray(w.sentences) && w.sentences.length) {
      w.sentences.forEach((sx, si) => {
        const ex = el('div', 'wrong-fb-ex');
        if (si === 0) ex.appendChild(document.createTextNode('例句：'));
        appendHighlighted(ex, sx[0], w.en);
        ex.appendChild(document.createTextNode('（' + sx[1] + '）'));
        body.appendChild(ex);
      });
    }
    // (6) 钩子放最下面
    if (typeof w.hook === 'string' && w.hook.trim()) {
      body.appendChild(el('div', 'wrong-fb-hook', '钩子：' + w.hook.trim()));
    }
    box.appendChild(body);
    const btn = el('button', 'choice-continue', '继续');
    btn.type = 'button';
    btn.style.cssText = 'display:block;margin:12px auto 2px;padding:9px 36px;font-size:16px;font-weight:700;border-radius:999px;border:none;cursor:pointer;background:#4a6cf7;color:#fff;';
    btn.addEventListener('click', () => { if (sess.awaitingNext) dontKnow(); });
    box.appendChild(btn);
    area.appendChild(box);
    // 手柄：把高亮焦点直接移到「继续」（padConfirm 也认 awaitingNext，A 即推进）
    try {
      const list = padTargets();
      const ci = list.indexOf(btn);
      if (ci >= 0) { padIdx = ci; padPaint(); }
    } catch (e) {}
    // 2026-12-08：旧版只把「继续」按钮 scrollIntoView(nearest)，真机上反馈
    // 面板大半截留在答题区可视范围之外，只露一条细格看不清。改为面板追加
    // 后把面板顶部对齐答题区顶部，整块从头读起，余下部分随答题区滚动看。
    try {
      requestAnimationFrame(function () {
        try { box.scrollIntoView({ block: 'start' }); } catch (e2) {}
      });
    } catch (e) {}
  }

  /* ---- 拼写模式 ---- */

  /* ★ PREVIEW 拼写题（学不背单词）：大字输入框本体 + ✕/💡/✓ 三圆钮。
   * 【2026-12-05 反转 bug 修复】旧版用 1px 隐藏 input + 镜像 div 同步显示：
   * 小米/红米中文输入法在不可见输入框里走组合输入时，候选/组合串的提交
   * 顺序与镜像 paint 的重排互相打架，真机实测字母逆序显示（打的字像从
   * 后往前长）。改法：取消隐藏+镜像，input 本身就是可见的大字输入框
   * （大字号、居中、绿色、letter-spacing 直接写在 input 上），IME 看到的
   * 就是用户看到的，不再有第二处状态可错位。词长提示改为单独一行的
   * 下划线槽位（只画目标长度、不镜像已打字母）。纯英文词打满长度后约
   * 250ms 自动判定（回车/✓ 保留作手动兜底）；判定标准不变，仍是完整
   * 拼写比对。💡 分级提示：1 音标 → 2 首字母 → 3 钩子；用了提示不影响
   * 判分。答错后 showSpellDiff 做逐字对照：上下两行等宽字体，错字母
   * 标红、缺位标 –、正确位置标绿（只对纯英文拼写；中文释义题只亮答案）。 */
  function buildSpellUI(w, target, submit) {
    const area = $('#answer-area');
    area.textContent = '';
    area.className = 'answer-area spell-area';
    const isEnWord = /^[a-z]+$/i.test(String(target || ''));
    const input = el('input');
    input.id = 'answer-input';
    input.type = 'text';
    input.autocomplete = 'off';
    input.setAttribute('autocorrect', 'off');
    input.setAttribute('autocapitalize', 'none');
    input.spellcheck = false;
    input.className = 'spell-big-input';
    const dispHint = el('div', 'spell-display-hint');
    dispHint.textContent = isEnWord ? '打字拼词，打满自动判定，不用按回车' : '在输入框里打字作答';
    let autoTimer = null;
    input.addEventListener('input', () => {
      if (!isEnWord) return;
      if (autoTimer) { clearTimeout(autoTimer); autoTimer = null; }
      if (!sess.locked && (input.value || '').length >= String(target).length) {
        autoTimer = setTimeout(() => { autoTimer = null; if (!sess.locked) submit(input.value); }, 250);
      }
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); submit(input.value); }
    });
    // 词长槽位：单独一行，只按目标长度画下划线，不跟随输入（防镜像错位）
    let slots = null;
    if (isEnWord) {
      slots = el('div', 'spell-slots');
      const t = String(target);
      for (let i = 0; i < t.length; i++) slots.appendChild(el('span', 'sd-slot', '_'));
      slots.addEventListener('click', () => { try { input.focus(); } catch (e) {} });
    }
    const row = el('div', 'spell-rounds');
    const skip = el('button', 'spell-round spell-skip', '✕');
    skip.type = 'button'; skip.id = 'spell-skip'; skip.title = '跳过，直接看答案';
    skip.addEventListener('click', () => { if (!sess.locked) dontKnow(); });
    const hint = el('button', 'spell-round spell-hint-btn', '💡');
    hint.type = 'button'; hint.id = 'spell-hint'; hint.title = '提示';
    hint.addEventListener('click', () => {
      if (sess.locked) return;
      sess.spellHint = (sess.spellHint || 0) + 1;
      if (sess.spellHint === 1) {
        dispHint.textContent = w.phonetic ? '音标：' + w.phonetic : '这词没有音标';
      } else if (sess.spellHint === 2) {
        if (/^[a-z]/i.test(String(target || '')) && !input.value) {
          input.value = String(target)[0];
        }
        dispHint.textContent = '首字母已给出，继续拼完它';
      } else if (sess.spellHint === 3) {
        dispHint.textContent = w.hook ? '钩子：' + w.hook : '这词没有钩子';
      } else {
        sess.spellHint = 3;
        dispHint.textContent = '没有更多提示了';
      }
      try { input.focus({ preventScroll: true }); } catch (e) {}
    });
    const ok = el('button', 'spell-round spell-ok', '✓');
    ok.type = 'button'; ok.id = 'spell-ok'; ok.title = '确认';
    ok.addEventListener('click', () => submit(input.value));
    row.appendChild(skip); row.appendChild(hint); row.appendChild(ok);
    area.appendChild(input);
    if (slots) area.appendChild(slots);
    area.appendChild(dispHint);
    area.appendChild(row);
    setTimeout(() => { try { input.focus({ preventScroll: true }); } catch (e) { input.focus(); } }, 60);
  }

  function showSpellDiff(val, target) {
    if (!/^[a-z]+$/i.test(String(target || '')) || !/^[a-z]*$/i.test(String(val || ''))) return;
    const area = $('#answer-area');
    if (!area) return;
    const a = String(val || '').toLowerCase(), b = String(target).toLowerCase();
    const m = a.length, n = b.length;
    const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
    for (let i = 0; i <= m; i++) dp[i][0] = i;
    for (let j = 0; j <= n; j++) dp[0][j] = j;
    for (let i = 1; i <= m; i++) for (let j = 1; j <= n; j++)
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    let i = m, j = n;
    const pairs = [];
    while (i > 0 || j > 0) {
      if (i > 0 && j > 0 && a[i - 1] === b[j - 1] && dp[i][j] === dp[i - 1][j - 1]) { pairs.push([a[i - 1], b[j - 1], true]); i--; j--; }
      else if (i > 0 && j > 0 && dp[i][j] === dp[i - 1][j - 1] + 1) { pairs.push([a[i - 1], b[j - 1], false]); i--; j--; }
      else if (i > 0 && dp[i][j] === dp[i - 1][j] + 1) { pairs.push([a[i - 1], '–', false]); i--; }
      else { pairs.push(['–', b[j - 1], false]); j--; }
    }
    pairs.reverse();
    const box = el('div', 'spell-diff');
    const rowY = el('div', 'spell-diff-row yours');
    const rowC = el('div', 'spell-diff-row correct');
    rowY.appendChild(el('span', 'spell-diff-tag', '你写的'));
    rowC.appendChild(el('span', 'spell-diff-tag', '正确'));
    pairs.forEach(([x, y, same]) => {
      rowY.appendChild(el('span', 'sd-ch' + (same ? ' sd-ok' : ' sd-bad'), x));
      rowC.appendChild(el('span', 'sd-ch' + (same ? ' sd-ok' : ' sd-bad'), y));
    });
    box.appendChild(rowY);
    box.appendChild(rowC);
    area.appendChild(box);
  }

  /* ---- 拼写答错讲解面板（2026-12-05 从正式站 v50 并入）：拼写关拼错
   *   不能只剩一行「记住它」——正确拼写（大字）+ 音标 + 中文释义全文 +
   *   钩子一次讲全（钩子直接显示，不用再点「看钩子」）。逐字对照不重复
   *   造：预览已有的 showSpellDiff（编辑距离版）比正式站的位置对齐版
   *   好，继续用它。挂在两处拼写答错分支的 grade() 之后。 */
  function showSpellExplain(w) {
    const area = $('#answer-area');
    if (!area) return;
    const box = el('div', 'spell-explain');
    const head = el('div', 'spell-explain-word');
    head.appendChild(el('span', 'spell-explain-en', w.en));
    if (w.phonetic) head.appendChild(el('span', 'spell-explain-phon', w.phonetic));
    box.appendChild(head);
    box.appendChild(el('div', 'spell-explain-zh', '中文意思：' + w.zh));
    if (Array.isArray(w.sentences) && w.sentences.length) {
      const exBox = el('div', 'spell-explain-exs');
      exBox.appendChild(el('div', 'fc-sent-label', '例句'));
      w.sentences.forEach((sx) => {
        const row = el('div', 'fc-sent');
        const en = el('div', 'fc-sent-en');
        appendHighlighted(en, sx[0], w.en);
        row.appendChild(en);
        row.appendChild(el('div', 'fc-sent-zh', sx[1]));
        exBox.appendChild(row);
      });
      box.appendChild(exBox);
    }
    if (typeof w.hook === 'string' && w.hook.trim()) {
      box.appendChild(el('div', 'spell-explain-hook', '钩子：' + w.hook.trim()));
    }
    area.appendChild(box);
    // 2026-12-08：同 showWrongFeedback，把面板顶部对齐答题区顶部完整显示。
    try {
      requestAnimationFrame(function () {
        try { box.scrollIntoView({ block: 'start' }); } catch (e2) {}
      });
    } catch (e) {}
  }

  /* ---- 答对简短讲解（2026-12-05 fix2）：音标 + 例句 + 钩子，进面板
   *   并把自动推进延到 1500ms（grade 里看 sess._infoHold），保证看得见。
   *   只在答对路径调用，答题前不渲染，不泄题。 ---- */
  function showCorrectInfo(w) {
    const area = $('#answer-area');
    if (!area) return;
    sess._infoHold = true;
    const box = el('div', 'correct-info');
    const head = el('div', 'ci-head');
    head.appendChild(el('span', 'ci-en', '✓ ' + w.en));
    if (w.phonetic) head.appendChild(el('span', 'ci-phon', w.phonetic));
    box.appendChild(head);
    if (Array.isArray(w.sentences) && w.sentences.length) {
      const ex = el('div', 'ci-ex');
      appendHighlighted(ex, w.sentences[0][0], w.en);
      ex.appendChild(document.createTextNode('（' + w.sentences[0][1] + '）'));
      box.appendChild(ex);
    }
    if (typeof w.hook === 'string' && w.hook.trim()) {
      box.appendChild(el('div', 'ci-hook', '钩子：' + w.hook.trim()));
    }
    area.appendChild(box);
  }

  /* ---- 听音选义答错讲解（2026-12-05 fix2）：此前听音关答错只有
   *   高亮 + 一行提示，没有成套讲解。补齐：英文大字 + 音标 + 完整
   *   释义 + 全部例句 + 钩子，与拼写讲解面板同规格。 ---- */
  function showListenFeedback(w) {
    const area = $('#answer-area');
    if (!area) return;
    const box = el('div', 'spell-explain listen-explain');
    const head = el('div', 'spell-explain-word');
    head.appendChild(el('span', 'spell-explain-en', w.en));
    if (w.phonetic) head.appendChild(el('span', 'spell-explain-phon', w.phonetic));
    box.appendChild(head);
    box.appendChild(el('div', 'spell-explain-zh', '中文意思：' + w.zh));
    if (Array.isArray(w.sentences) && w.sentences.length) {
      const exBox = el('div', 'spell-explain-exs');
      exBox.appendChild(el('div', 'fc-sent-label', '例句'));
      w.sentences.forEach((sx) => {
        const row = el('div', 'fc-sent');
        const en = el('div', 'fc-sent-en');
        appendHighlighted(en, sx[0], w.en);
        row.appendChild(en);
        row.appendChild(el('div', 'fc-sent-zh', sx[1]));
        exBox.appendChild(row);
      });
      box.appendChild(exBox);
    }
    if (typeof w.hook === 'string' && w.hook.trim()) {
      box.appendChild(el('div', 'spell-explain-hook', '钩子：' + w.hook.trim()));
    }
    area.appendChild(box);
    // 2026-12-08：同 showWrongFeedback，把面板顶部对齐答题区顶部完整显示。
    try {
      requestAnimationFrame(function () {
        try { box.scrollIntoView({ block: 'start' }); } catch (e2) {}
      });
    } catch (e) {}
  }

  function renderSpell(w, wordEl, phon, prompt) {
    const zhToEn = sess.dir === 'zh2en';
    setHead(wordEl, phon, zhToEn ? w.zh : w.en, zhToEn ? '' : w.phonetic,
      zhToEn ? '写出对应的英文单词' : '写出中文释义（多个义项写其中一个即可）', zhToEn);
    sess.spellHint = 0;
    const target = zhToEn ? w.en : w.zh;
    const submit = (val) => {
      if (sess.locked) return;
      sess.locked = true;
      sess.revealed = true;
      const res = judge(val, target);
      const input = $('#answer-input');
      if (res.ok) {
        if (input) input.classList.add('ok');
        showCorrectInfo(w);
        grade(w, true, $('#spell-ok'));
      } else {
        if (input) input.classList.add('bad');
        try { input.blur(); } catch (e) {}
        if (res.near) fbInfo('差一点：' + res.hint);
        showSpellDiff(val, target);
        grade(w, false, $('#spell-ok'), target);
        showSpellExplain(w);
      }
    };
    buildSpellUI(w, target, submit);
  }

  function norm(s) {
    return String(s || '')
      .toLowerCase()
      .replace(/[　\s]+/g, '')
      .replace(/[，,。.、;；:：!！?？'"“”‘’()（）\[\]【】…—-]/g, '');
  }

  /** 返回 {ok, near, hint}；中文按分号拆开逐段比对 */
  function judge(input, target) {
    const a = norm(input);
    if (!a) return { ok: false, near: false };
    const segs = String(target).split(/[;；,，、\/]/).map(norm).filter(Boolean);
    if (a === norm(target)) return { ok: true };
    if (segs.includes(a)) return { ok: true };
    // 中文多义项：输入任意一段也算对
    if (segs.some((s) => s.length > 1 && a.includes(s))) return { ok: true };

    // 英文拼写差一个字符：给出提示但不算对
    const t = norm(target);
    if (/^[a-z]+$/.test(t) && /^[a-z]+$/.test(a) && t.length > 4 && editDistance(a, t) === 1) {
      return { ok: false, near: true, hint: `少/错了一个字母（答案 ${t.length} 个字母）` };
    }
    return { ok: false };
  }

  function editDistance(a, b) {
    if (Math.abs(a.length - b.length) > 1) return 2;
    const m = a.length, n = b.length;
    let prev = Array.from({ length: n + 1 }, (_, i) => i);
    for (let i = 1; i <= m; i++) {
      const cur = [i];
      for (let j = 1; j <= n; j++) {
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      }
      prev = cur;
    }
    return prev[n];
  }

  /* ---- 听音拼写（v28 第 6 关）：只听发音，拼出单词 ---- */
  function renderListenSpell(w, wordEl, phon, prompt) {
    setHead(wordEl, phon, '🎧', '', '听发音，拼出这个单词', false);
    phon.textContent = '· · ·';
    setTimeout(() => speak(w.en, $('#big-sound')), 220);
    sess.spellHint = 0;
    const submit = (val) => {
      if (sess.locked) return;
      sess.locked = true;
      const res = judge(val, w.en);
      if (res.ok) showCorrectInfo(w);
      // ★ v32（2026-11-27）：揭晓时英文、音标、中文意思一起亮出来——
      //   用户拼到第 6 关时常已忘记词义，而此前答对答错都不显示中文。
      wordEl.textContent = w.en;
      phon.textContent = w.phonetic || '';
      prompt.textContent = '中文意思：' + w.zh;
      const input = $('#answer-input');
      if (res.ok) {
        if (input) input.classList.add('ok');
        grade(w, true, $('#spell-ok'));
      } else {
        if (input) input.classList.add('bad');
        try { input.blur(); } catch (e) {}
        if (res.near) fbInfo('差一点：' + res.hint);
        showSpellDiff(val, w.en);
        grade(w, false, $('#spell-ok'), w.en);
        showSpellExplain(w);
      }
    };
    buildSpellUI(w, w.en, submit);
  }

  /* ---- 听音模式 ---- */
  function renderListen(w, wordEl, phon, prompt) {
    setHead(wordEl, phon, '🎧', '', '听发音，选出正确的中文释义', false);
    phon.textContent = '· · ·';
    setTimeout(() => speak(w.en, $('#big-sound')), 220);

    const correct = w.zh;
    const pool = db.words.filter((x) => x.id !== w.id && x.zh !== correct);
    const picks = [];
    const seen = new Set([correct]);
    for (const x of shuffle(pool)) {
      if (seen.has(x.zh)) continue;
      seen.add(x.zh);
      picks.push(x.zh);
      if (picks.length === 3) break;
    }

    const area = $('#answer-area');
    area.textContent = '';
    area.className = 'answer-area';
    const wrap = el('div', 'choice-list');
    shuffle([correct, ...picks]).forEach((text, i) => {
      const b = el('button', 'choice-btn', text);
      b.type = 'button';
      b.dataset.key = String(i + 1);
      b.addEventListener('click', () => {
        if (sess.locked) return;
        sess.locked = true;
        const ok = text === correct;
        b.classList.add(ok ? 'right' : 'wrong');
        if (!ok) $$('.choice-btn').forEach((x) => { if (x.textContent === correct) x.classList.add('right'); });
        wordEl.textContent = w.en;
        wordEl.classList.remove('zh');
        $('#study-phonetic').textContent = w.phonetic || '';
        if (ok) showCorrectInfo(w);
        grade(w, ok, ok ? b : null);
        if (!ok) showListenFeedback(w);
      });
      wrap.appendChild(b);
    });
    area.appendChild(wrap);
    if (!picks.length) fbInfo('词库太小，选项不足 —— 先去词库多导入几个词。');
  }

  /* ---- 闪卡模式 ---- */
  function renderFlash(w, wordEl, phon, prompt) {
    setHead(wordEl, phon, '', '', '', false);
    $('#study-word').textContent = '';
    $('#study-phonetic').textContent = '';

    const area = $('#answer-area');
    area.textContent = '';
    area.className = 'answer-area';

    const front = sess.dir === 'en2zh' ? w.en : w.zh;
    const back = sess.dir === 'en2zh' ? w.zh : w.en;

    const holder = el('div');
    holder.style.width = '100%';

    const card = el('div', 'flash-card');
    card.tabIndex = 0;
    card.setAttribute('role', 'button');
    card.setAttribute('aria-label', '点击翻转卡片');
    const inner = el('div', 'flash-inner');

    const f1 = el('div', 'flash-face front');
    f1.appendChild(el('div', 'fc-word', front));
    f1.appendChild(el('div', 'fc-hint', sess.dir === 'en2zh' ? (w.phonetic || '点击翻转查看释义') : '点击翻转查看英文'));

    const f2 = el('div', 'flash-face back');
    f2.appendChild(el('div', 'fc-meaning', back));
    f2.appendChild(el('div', 'fc-hint', sess.dir === 'en2zh' ? w.en : (w.phonetic || '')));

    inner.appendChild(f1);
    inner.appendChild(f2);
    card.appendChild(inner);

    let flipped = false;
    let rated = false;
    const flip = () => {
      if (flipped) return;
      flipped = true;
      sess.revealed = true;
      refreshSoundBtn();
      card.classList.add('flipped');
      if (sentBox.childNodes.length) sentBox.hidden = false;
      actions.hidden = false;
      if (!pronBlocked(w.en)) speak(w.en, $('#big-sound')); // v45：翻卡即朗读（旧写法被 pronGated 按关卡误挡，闪卡一直不发声；pronBlocked 已含「已揭示/第一关放行」判断）
    };
    card.addEventListener('click', flip);
    card.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); flip(); }
    });

    // 例句：只在翻开卡片后显示（答案面）；拼写/听音/选择模式不走 renderFlash
    const sentBox = el('div', 'fc-sentences');
    sentBox.hidden = true;
    if (Array.isArray(w.sentences) && w.sentences.length) {
      sentBox.appendChild(el('div', 'fc-sent-label', '例句'));
      w.sentences.forEach((s) => {
        const row = el('div', 'fc-sent');
        row.appendChild(el('div', 'fc-sent-en', s[0]));
        row.appendChild(el('div', 'fc-sent-zh', s[1]));
        sentBox.appendChild(row);
      });
    }
    // 钩子：显示在例句下方（翻开后）；没有钩子时留一个「添加钩子」入口
    const hookBox = el('div', 'fc-hook');
    const renderHook = () => {
      hookBox.textContent = '';
      if (w.hook) {
        hookBox.appendChild(el('div', 'fc-sent-label', '钩子'));
        hookBox.appendChild(el('div', 'fc-hook-text', w.hook));
      }
      const editBtn = el('button', 'fc-hook-edit', w.hook ? '✎ 编辑钩子' : '＋ 添加钩子');
      editBtn.type = 'button';
      editBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const input = el('input', 'fc-hook-input');
        input.type = 'text';
        input.value = w.hook || '';
        input.placeholder = '输入谐音钩子，如：阿Q → 阿Q跟人吵架';
        input.maxLength = 120;
        const saveBtn = el('button', 'fc-hook-save', '保存');
        saveBtn.type = 'button';
        const cancelBtn = el('button', 'fc-hook-cancel', '取消');
        cancelBtn.type = 'button';
        const row = el('div', 'fc-hook-editor');
        row.appendChild(input);
        row.appendChild(saveBtn);
        row.appendChild(cancelBtn);
        hookBox.textContent = '';
        hookBox.appendChild(row);
        try { input.focus(); input.setSelectionRange(input.value.length, input.value.length); } catch (err) {}
        const commit = () => {
          const v = input.value.trim();
          if (v) w.hook = v; else delete w.hook;
          save();
          renderHook();
        };
        saveBtn.addEventListener('click', (ev) => { ev.stopPropagation(); commit(); });
        cancelBtn.addEventListener('click', (ev) => { ev.stopPropagation(); renderHook(); });
        input.addEventListener('keydown', (ev) => {
          ev.stopPropagation();
          if (ev.key === 'Enter') commit();
          if (ev.key === 'Escape') renderHook();
        });
        input.addEventListener('click', (ev) => ev.stopPropagation());
      });
      hookBox.appendChild(editBtn);
    };
    renderHook();
    sentBox.appendChild(hookBox);

    const actions = el('div', 'flash-actions');
    actions.hidden = true;
    // ★ PREVIEW 闪卡自评三档（学墨墨）：认识绿 / 模糊橙 / 忘记红，三等分描边大按钮
    const know = el('button', 'flash-grade know', '认识');
    const fuzzy = el('button', 'flash-grade fuzzy', '模糊');
    const forget = el('button', 'flash-grade forget', '忘记');
    know.type = fuzzy.type = forget.type = 'button';
    know.addEventListener('click', (e) => {
      e.stopPropagation();
      if (rated) return;
      rated = true;
      grade(w, true, know);
    });
    fuzzy.addEventListener('click', (e) => {
      e.stopPropagation();
      if (rated) return;
      rated = true;
      grade(w, true, fuzzy, undefined, undefined, { fuzzy: true });
    });
    forget.addEventListener('click', (e) => {
      e.stopPropagation();
      if (rated) return;
      rated = true;
      grade(w, false, forget);
    });
    actions.appendChild(know);
    actions.appendChild(fuzzy);
    actions.appendChild(forget);

    holder.appendChild(card);
    holder.appendChild(sentBox);
    holder.appendChild(actions);
    // v72：「老记不住」标记 + 留言工具条由闪卡自己挂进 holder（答题按钮
    // 下方、普通块流）。v71 时靠 renderCard 往 #answer-area 尾部追加，
    // 但 #answer-area 是 flex 行容器，工具条被挤出可视区，用户在认读
    // 复习卡上根本看不到（2026-12-16 实测）。renderCard 已对 card 模式
    // 跳过统一追加，不会重复。
    try { holder.appendChild(wordToolsV71(w)); } catch (e) { try { console.warn('wordToolsV71', e); } catch (e2) {} }
    area.appendChild(holder);
    setTimeout(() => { try { card.focus({ preventScroll: true }); } catch (e) {} }, 60);
  }


  /* ------------------------------------------------------------------ *
   * v56：P 级终检·造句 + 新词 6 步编码 + 识别快照
   * ------------------------------------------------------------------ */
  // P 级终检（第 6 关）：给词 + 给中文义 + 给一个已背过的作文句型，
  // 用户把词放进句型造一个句子，自评「用对了 / 没用对」。
  // 自评一次即判分（required=1），过关才推进 SRS。
  function renderSentence(w, wordEl, phon, prompt) {
    setHead(wordEl, phon, w.en, w.phonetic || '', '', false);
    wordEl.textContent = w.en;
    phon.textContent = w.phonetic || '';
    prompt.textContent = '第 6 关 · 终检造句（仅 P 级）：把这个词放进句型里造一个正确的句子';
    const area = $('#answer-area');
    area.textContent = '';
    area.className = 'answer-area';
    const holder = el('div');
    holder.style.cssText = 'width:100%;text-align:center;';
    const zhLine = el('div', 'sentence-zh', w.zh);
    zhLine.style.cssText = 'font-size:17px;line-height:1.6;margin:6px 0 2px;';
    holder.appendChild(zhLine);
    // 句型按词固定（同一词总用同一句型，便于反复练熟）。
    let h = 0;
    for (let i = 0; i < w.en.length; i++) h = (h * 31 + w.en.charCodeAt(i)) >>> 0;
    const pat = SENTENCE_PATTERNS[h % SENTENCE_PATTERNS.length];
    const patLine = el('div', 'sentence-pattern', '句型：' + pat.zh + '　' + pat.en);
    patLine.style.cssText = 'font-size:14px;line-height:1.7;color:#a7adba;margin:8px 0 12px;';
    holder.appendChild(patLine);
    const ta = el('textarea', 'sentence-input');
    ta.rows = 3;
    ta.placeholder = '在这里写你的句子（英文）……';
    ta.style.cssText = 'width:100%;max-width:520px;font-size:16px;line-height:1.6;padding:10px 12px;border-radius:10px;border:1px solid var(--line,#3a4152);background:var(--card,#171b24);color:inherit;resize:vertical;';
    holder.appendChild(ta);
    const fb = $('#study-feedback');
    const checkBtn = el('button', 'primary-button', '提交 AI 批改');
    checkBtn.type = 'button';
    checkBtn.style.marginTop = '10px';
    checkBtn.addEventListener('click', () => {
      const sent = (ta.value || '').trim();
      if (!sent) { fb.textContent = '先写一句再核对。'; fb.className = 'study-feedback'; return; }
      // 核对页：展示句型 + 用户句子，AI 直接判定过/不过。
      area.textContent = '';
      const done = el('div');
      done.style.cssText = 'width:100%;text-align:center;';
      done.appendChild(el('div', 'sentence-zh', w.en + '　' + w.zh));
      const pat2 = el('div', 'sentence-pattern', '句型：' + pat.zh + '　' + pat.en);
      pat2.style.cssText = 'font-size:14px;line-height:1.7;color:#a7adba;margin:8px 0;';
      done.appendChild(pat2);
      const mine = el('div', 'sentence-mine', '你的句子：' + sent);
      mine.style.cssText = 'font-size:16px;line-height:1.7;margin:10px 0;';
      done.appendChild(mine);
      // AI 直接判定（v59 正式版）：AI 成功时无自评按钮，判定直接决定过/不过；
      // 「下一题」只是翻页。仅 AI 失败/超时才临时出现自评兜底，防卡死。
      let graded = false;
      const gradeOnce = (ok, btn) => {
        if (graded) return;
        graded = true;
        if (btn) btn.disabled = true;
        grade(w, ok, btn || null);
      };
      const aiBox = el('div', 'sentence-ai-box');
      aiBox.style.cssText = 'margin:12px auto;max-width:560px;';
      const aiBtn = el('button', 'primary-button', '🤖 AI 批改中……');
      aiBtn.type = 'button';
      aiBtn.disabled = true;
      const aiOut = el('div', 'sentence-ai-out');
      aiOut.style.cssText = 'margin-top:10px;font-size:15px;line-height:1.7;text-align:left;';
      aiBox.appendChild(aiBtn);
      aiBox.appendChild(aiOut);
      done.appendChild(aiBox);
      // 兜底行：默认隐藏，AI 失败时才显示（重试 + 临时自评）
      const fallbackRow = el('div');
      fallbackRow.style.cssText = 'display:none;gap:10px;justify-content:center;margin-top:12px;flex-wrap:wrap;';
      const okB = el('button', 'primary-button', '✓ 用对了（自评兜底）');
      okB.type = 'button';
      okB.addEventListener('click', () => gradeOnce(true, okB));
      const noB = el('button', 'outline-button', '✗ 没用对（自评兜底）');
      noB.type = 'button';
      noB.addEventListener('click', () => gradeOnce(false, noB));
      fallbackRow.appendChild(okB);
      fallbackRow.appendChild(noB);
      done.appendChild(fallbackRow);
      const showFallback = (msg) => {
        aiOut.textContent = '⚠️ ' + msg + '。可以重试批改，或用下面自评兜底过这一题。';
        aiBtn.disabled = false;
        aiBtn.textContent = '🤖 重试批改';
        fallbackRow.style.display = 'flex';
      };
      const runAi = async () => {
        if (graded) return;
        aiBtn.disabled = true;
        aiBtn.textContent = '🤖 AI 批改中……';
        aiOut.textContent = '';
        fallbackRow.style.display = 'none';
        try {
          const ctrl = new AbortController();
          const timer = setTimeout(() => ctrl.abort(), 30000);
          let r;
          try {
            r = await fetch('/api/study/sentence-check', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              credentials: 'same-origin',
              body: JSON.stringify({ word: w.en, zh: w.zh, patternEn: pat.en, patternZh: pat.zh, sentence: sent }),
              signal: ctrl.signal,
            });
          } finally { clearTimeout(timer); }
          const j = await r.json().catch(() => ({}));
          if (!r.ok || !j.ok) {
            showFallback('AI 批改失败：' + (j.error || ('HTTP ' + r.status)));
            return;
          }
          const pass = j.verdict === 'correct' || j.verdict === 'mostly';
          const label = j.verdict === 'correct' ? '✅ AI 判定：用对了，算过'
            : j.verdict === 'mostly' ? '🟡 AI 判定：基本对，算过（看下面纠正点）'
            : '❌ AI 判定：没用对，不算过';
          aiOut.textContent = '';
          const head = el('div', '', label);
          head.style.cssText = 'font-weight:700;font-size:16px;';
          aiOut.appendChild(head);
          if (j.corrected) {
            const c = el('div', '', '改好的句子：' + j.corrected);
            c.style.cssText = 'margin-top:6px;';
            aiOut.appendChild(c);
          }
          if (j.explanation) {
            const x = el('div', '', '说明：' + j.explanation);
            x.style.cssText = 'margin-top:6px;color:#a7adba;';
            aiOut.appendChild(x);
          }
          aiBtn.style.display = 'none';
          fallbackRow.style.display = 'none';
          if (pass) {
            const nextBtn = el('button', 'primary-button', '下一题 →');
            nextBtn.type = 'button';
            nextBtn.style.marginTop = '14px';
            nextBtn.addEventListener('click', () => gradeOnce(true, nextBtn));
            aiOut.appendChild(nextBtn);
          } else {
            const note = el('div', '', '看完改句和说明，点下方「知道了，下一词」继续。');
            note.style.cssText = 'margin-top:10px;font-size:12px;color:#a7adba;';
            aiOut.appendChild(note);
            gradeOnce(false, null);
          }
        } catch (e) {
          const msg = (e && e.name === 'AbortError') ? 'AI 批改超时（30 秒）' : ('网络错误：' + (e && e.message ? e.message : '未知'));
          showFallback(msg);
        }
      };
      aiBtn.addEventListener('click', runAi);
      runAi();
      area.appendChild(done);
    });
    holder.appendChild(checkBtn);
    area.appendChild(holder);
    setTimeout(() => { try { ta.focus({ preventScroll: true }); } catch (e) {} }, 60);
  }

  // 识别快照（编码第 6 步）：1 道选择题，不计分、不计入过关、不推进 SRS。
  // 只把「认没认出来 + 犹豫毫秒」随记录发服务器（snapshot 标记，服务端只聚合
  // 计时、不动阶段）。不走 grade()，避免污染统计与 SRS。
  function emitSnapshot(w, ok) {
    const ms = (sess.qShownAt && Date.now() - sess.qShownAt >= 0) ? Math.round(Date.now() - sess.qShownAt) : null;
    const rec = {
      id: 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
      en: w.en, stage: sess.stage || 0, mode: 'choice', dir: 'en2zh',
      ok: !!ok, ts: Date.now(), snapshot: true
    };
    if (ms != null) rec.ms = ms;
    db.dayLog = db.dayLog || [];
    db.dayLog.push(rec);
    if (db.dayLog.length > 2000) db.dayLog = db.dayLog.slice(-2000);
    db.outbox = db.outbox || [];
    db.outbox.push(rec);
    if (db.outbox.length > 1000) db.outbox = db.outbox.slice(-1000);
    noteBatchScore(ok); // v64：快照是计分题，计入本组对错（编码步不算）
    save();
    flushOutbox();
    return rec;
  }

  // 今天已编码的词（db.encDay / db.encEns），每天清零。
  function markEncoded(w) {
    const k = todayKey();
    if (db.encDay !== k) { db.encDay = k; db.encEns = []; }
    if (db.encEns.indexOf(w.en) < 0) db.encEns.push(w.en);
    save();
  }
  function encodedToday(en) {
    return db.encDay === todayKey() && Array.isArray(db.encEns) && db.encEns.indexOf(en) >= 0;
  }

  // v69：新词首编码走五步（看形听音 → 先猜 → 核对 → 难词/猜错编
  // 三段链锚点 → 立即无提示提取 2 次），见 renderEncode。编码本身
  // 不推进 SRS（过关在 ladder 终检关），只在 db.encEns 记「今天已编过」。
  function startEncodeSession(words, after) {
    const list = (words || []).filter((w) => w && isNew(w) && !encodedToday(w.en));
    if (!list.length) return false;
    sess.afterEncode = after || null;
    startSession(list, 'encode', 'en2zh');
    toast('新词首编码（五步）：' + list.length + ' 个词。看形听音 → 先猜 → 核对 → 难词编锚点 → 提取 2 次。');
    return true;
  }

  // v68 故事验证组：STORY_GROUP_V68 的 5 个高频未学词，独立入口。
  // 首次点：走编码（第 1 步强制先写自己的故事）；今天都编完后再点 = 无提示复测
  // （闪卡英→汉，先自己想，答错才出故事救援）。不走新词闸门、不动 due 队列/批次。
  function startStoryGroupV68() {
    const list = STORY_GROUP_V68.map((en) => db.words.find((x) => x.en === en)).filter(Boolean);
    if (!list.length) return toast('故事验证组的词不在词库里');
    db.stats = db.stats || {};
    if (!db.stats.storyGroup) { db.stats.storyGroup = { ens: STORY_GROUP_V68.slice(), started: todayKey() }; save(); }
    const fresh = list.filter((w) => isNew(w) && !encodedToday(w.en));
    if (fresh.length && startEncodeSession(fresh, { type: 'story' })) return;
    toast('故事验证组 · 无提示复测：先自己想，答错了才看你的故事');
    startSession(list, 'card', 'en2zh');
  }

  // v63：编码快照是第二遍——延后排队，隔至少 5 个词再出现，不再紧跟编码。
  // 队列里没别的词时（只剩它）只能当场快照。编码本身在延后时即记「今天编过」，
  // 中途退出丢的只是快照，不用重走 6 步。
  function deferEncodeSnapshot(w) {
    const remain = sess.queue.length - (sess.pos + 1);
    if (remain <= 0) { sess.encStep = 6; renderCard(); return; }
    sess.encSnapPending = sess.encSnapPending || {};
    sess.encSnapPending[w.id] = true;
    markEncoded(w);
    requeueSpaced(w.id);
    nextCard();
  }

  // v69 首编码五步（2026-12-14 三家 AI 会诊定型，取代 v56 六步）：
  //   1 看词形 + 听发音（不给中文）
  //   2 先猜义 10 秒（写下猜测——猜错也算先提取，生成/测试效应）
  //   3 核对释义（猜对猜错都明说）
  //   4 只有难词 / 猜错 / 故事验证组才走三段链联想（词形特征 → 画面
  //     → 词义），保存锚点即自动排 +3 天无提示回测
  //   5 立即遮中文无提示提取 2 次（连对 2 次才算首编码完成；两轮
  //     都失败也放行，但词进重置队列，不无限循环）
  // 编码本身不推进 SRS（与旧版一致），提取尝试走 emitSnapshot 记时。
  function guessMatchesV69(guess, zh) {
    const g = String(guess || '').replace(/[\s，。、；;：:·・「」『』（）()]/g, '');
    if (!g) return false;
    const z = String(zh || '');
    const segs = z.split(/[，、；;／/·]/).map((s) => s.replace(/[\s（）()]/g, '')).filter(Boolean);
    for (const s of segs) { if (s === g) return true; }
    if (g.length >= 2 && z.replace(/[\s，。、；;：:·・「」『』（）()]/g, '').indexOf(g) >= 0) return true;
    for (const s of segs) { if (s.length >= 2 && g.indexOf(s) >= 0) return true; }
    return false;
  }
  function renderEncode(w, wordEl, phon, prompt) {
    if (sess.encWordId !== w.id) {
      sess.encWordId = w.id;
      sess.encStep = 1;
      sess.encSub = '';
      sess.encGuessText = '';
      sess.encGuessOk = false;
      sess.encPullOk = 0;
      sess.encPullRounds = 0;
    }
    const step = sess.encStep || 1;
    const tier = tierOf(w);
    const area = $('#answer-area');
    area.textContent = '';
    area.className = 'answer-area';
    const fb = $('#study-feedback');
    fb.textContent = '';
    fb.className = 'study-feedback';
    const holder = el('div');
    holder.style.cssText = 'width:100%;text-align:center;';
    const nextBtn = (label, fn) => {
      const b = el('button', 'primary-button', label);
      b.type = 'button';
      b.style.marginTop = '12px';
      b.addEventListener('click', fn);
      return b;
    };
    const stepTag = '首编码第 ' + step + ' / 5 步 · ' + (tier === 'P' ? 'P 级（写作词）' : 'R 级（识别词）');
    const headEn = () => {
      setHead(wordEl, phon, w.en, w.phonetic || '', '', false);
      wordEl.textContent = w.en;
      phon.textContent = w.phonetic || '';
    };
    const zhLineBig = () => {
      const zhLine = el('div', 'encode-zh', w.zh);
      zhLine.style.cssText = 'font-size:20px;line-height:1.6;margin:10px 0;font-weight:600;';
      holder.appendChild(zhLine);
    };

    if (step === 1) {
      headEn();
      prompt.textContent = stepTag + ' · 看词形 + 听发音：先记住它的样子和读音（中文先不给）';
      const tip = el('div', 'encode-tip', '盯着词形看一遍，听一遍发音，自己跟读一遍。');
      tip.style.cssText = 'font-size:15px;line-height:1.6;margin:10px 0;opacity:.85;';
      holder.appendChild(tip);
      holder.appendChild(nextBtn('看好了，去猜意思 →', () => { sess.encStep = 2; renderCard(); }));
      area.appendChild(holder);
      if (!pronBlocked(w.en)) speak(w.en, $('#big-sound'));
    } else if (step === 2) {
      headEn();
      prompt.textContent = stepTag + ' · 先猜：它是什么意思？（先提取再核对，猜错也没关系）';
      const cd = el('div', 'encode-countdown', '⏱ 10 秒，先自己想，别翻书');
      cd.style.cssText = 'font-size:14px;color:#a7adba;margin:6px 0;';
      holder.appendChild(cd);
      let sec = 10;
      const timer = setInterval(() => {
        sec--;
        if (sec > 0) cd.textContent = '⏱ ' + sec + ' 秒，先自己想，别翻书';
        else { cd.textContent = '⏱ 时间到，写下你的猜测（没头绪就点下面）'; clearInterval(timer); }
      }, 1000);
      const inp = el('input', 'encode-input');
      inp.type = 'text';
      inp.placeholder = '把你猜的中文意思写在这里……';
      inp.autocomplete = 'off';
      inp.style.cssText = 'width:100%;max-width:340px;font-size:17px;padding:10px 12px;border-radius:10px;border:1px solid var(--line,#3a4152);background:var(--card,#171b24);color:inherit;text-align:center;';
      holder.appendChild(inp);
      const go = (hasGuess) => {
        clearInterval(timer);
        sess.encGuessText = hasGuess ? (inp.value || '').trim() : '';
        sess.encGuessOk = hasGuess && guessMatchesV69(sess.encGuessText, w.zh);
        sess.encStep = 3;
        renderCard();
      };
      holder.appendChild(nextBtn('就这样，核对 →', () => go(true)));
      const skip = el('button', 'outline-button', '完全没头绪');
      skip.type = 'button';
      skip.style.marginTop = '8px';
      skip.addEventListener('click', () => go(false));
      holder.appendChild(skip);
      inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(true); });
      area.appendChild(holder);
      setTimeout(() => { try { inp.focus({ preventScroll: true }); } catch (e) {} }, 60);
    } else if (step === 3) {
      headEn();
      prompt.textContent = stepTag + ' · 核对：看清楚它到底是什么意思';
      zhLineBig();
      if (w.sentences && w.sentences[0]) { const sLine = el('div', 'encode-scene', w.sentences[0][0] + '　' + (w.sentences[0][1] || '')); sLine.style.cssText = 'font-size:14px;line-height:1.6;margin:6px 0;opacity:.85;'; holder.appendChild(sLine); }
      const verdict = el('div', 'encode-verdict');
      verdict.style.cssText = 'font-size:16px;line-height:1.6;margin:10px 0;font-weight:600;';
      if (sess.encGuessOk) verdict.textContent = '✓ 猜对了——你猜的「' + sess.encGuessText + '」就是它。';
      else if (sess.encGuessText) verdict.textContent = '✗ 你猜的是「' + sess.encGuessText + '」，不对。正确意思看上面，这次记牢。';
      else verdict.textContent = '这次没猜出来没关系——正确意思看上面，这次记牢。';
      holder.appendChild(verdict);
      const storyWord = (typeof STORY_GROUP_V68 !== 'undefined') && STORY_GROUP_V68.indexOf(w.en) >= 0;
      const needAnchor = !sess.encGuessOk || isHardWord(w) || storyWord;
      sess.encNeedAnchor = needAnchor;
      holder.appendChild(nextBtn(needAnchor ? '下一步：给它编个锚点 →' : '下一步：立即提取自测 →', () => { sess.encStep = needAnchor ? 4 : 5; sess.encSub = 'ask'; renderCard(); }));
      area.appendChild(holder);
    } else if (step === 4) {
      headEn();
      prompt.textContent = stepTag + ' · 三段链联想：词形特征 → 画面 → 词义（画面最后要落到意思上）';
      const zhLine = el('div', 'encode-zh', w.zh);
      zhLine.style.cssText = 'font-size:16px;line-height:1.6;margin:8px 0;';
      holder.appendChild(zhLine);
      const ref = anchorV66(w);
      if (ref) { const rLine = el('div', 'encode-anchor-ref', '参考（系统给的，别照抄）：' + ref); rLine.style.cssText = 'font-size:13px;line-height:1.6;margin:4px 0;color:#2ca58d;opacity:.85;'; holder.appendChild(rLine); }
      const mkInput = (ph, val, multi) => {
        const t = document.createElement(multi ? 'textarea' : 'input');
        if (!multi) t.type = 'text';
        t.placeholder = ph;
        t.value = val || '';
        t.maxLength = 200;
        t.style.cssText = 'display:block;width:100%;max-width:440px;margin:8px auto;font-size:15px;padding:10px;border-radius:10px;border:1px solid var(--line,#3a4152);background:var(--card,#171b24);color:inherit;' + (multi ? 'min-height:56px;' : '');
        holder.appendChild(t);
        return t;
      };
      const inForm = mkInput('① 词形特征：如 gen- 像「跟」、-ate 像「吃」……', '', false);
      const taScene = mkInput('② 画面：一句话，声音 + 画面（如 gen跟er吃，跟着别人生成视频）', assocV67(w.en), true);
      const inMean = mkInput('③ 词义：用自己的话说一遍它的意思', '', false);
      const sil = document.createElement('button'); sil.type = 'button'; sil.className = 'outline-button'; sil.textContent = silentV67() ? '🔇 图书馆静音模式：开（耳机默想）' : '🔇 图书馆静音模式：关'; sil.style.marginTop = '4px'; sil.addEventListener('click', () => { try { localStorage.setItem('words-silent-v67', silentV67() ? '0' : '1'); } catch (e) {} renderCard(); }); holder.appendChild(sil);
      // v70：编不出画面不许卡死——「想不出，跳过」走直记路线（意思在
      // 上一步和本步顶部都看过），直接进第 5 步遮中文提取 2 次：
      // 不保存锚点、不算错、不挡队列。「让 Muse 给画面」把词记进
      // 后端名单（hook-requests），同样走直记路线，不阻塞。
      const directRouteV70 = () => { sess.encStep = 5; sess.encSub = 'ask'; renderCard(); };
      const escRow = el('div');
      escRow.style.cssText = 'display:flex;gap:10px;justify-content:center;margin-top:10px;flex-wrap:wrap;';
      const skipB = el('button', 'outline-button', '想不出，跳过');
      skipB.type = 'button';
      skipB.addEventListener('click', directRouteV70);
      const hookB = el('button', 'outline-button', '让 Muse 给画面');
      hookB.type = 'button';
      hookB.addEventListener('click', () => {
        try {
          fetch('/api/study/hook-request', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'same-origin',
            body: JSON.stringify({ en: w.en })
          }).then((r) => {
            if (r && r.status === 401 && typeof showAdminLoginBanner === 'function') showAdminLoginBanner();
          }).catch(() => {});
        } catch (e) {}
        toast('已记下：Muse 会给「' + w.en + '」配画面。这个词先走直记。');
        directRouteV70();
      });
      escRow.appendChild(skipB);
      escRow.appendChild(hookB);
      holder.appendChild(escRow);
      // v71：标记/留言工具条（老记不住 + 留言给 Muse），数据存服务端。
      holder.appendChild(wordToolsV71(w));
      holder.appendChild(nextBtn('保存锚点，去提取自测 →', () => {
        const form = (inForm.value || '').trim();
        const scene = (taScene.value || '').trim();
        const mean = (inMean.value || '').trim() || (primaryGloss(w.zh) || w.zh);
        if (!scene) {
          fb.textContent = '② 画面先写一句再走：拆词、谐音、画面，一句话就行——锚点靠它，3 天后还要无提示回测。';
          fb.className = 'study-feedback bad';
          try { taScene.focus(); } catch (e) {}
          return;
        }
        saveAssocV67(w.en, scene);
        upsertAnchorFromEncode(w, [form, scene, mean].filter(Boolean).join(' → '));
        sess.encStep = 5;
        sess.encSub = 'ask';
        renderCard();
      }));
      area.appendChild(holder);
    } else {
      // 第 5 步：立即无提示提取 2 次（连对 2 次才算完成）。
      headEn();
      const sub = sess.encSub || 'ask';
      if (sub === 'ask') {
        prompt.textContent = stepTag + ' · 提取 ' + ((sess.encPullOk || 0) + 1) + ' / 2：看着英文，出声说出中文意思';
        const tip = el('div', 'encode-tip', '中文已遮住。说出来，别只在心里想。');
        tip.style.cssText = 'font-size:15px;margin:10px 0;opacity:.85;';
        holder.appendChild(tip);
        holder.appendChild(nextBtn('说完了，看答案核对', () => { sess.encSub = 'check'; renderCard(); }));
      } else if (sub === 'check') {
        prompt.textContent = stepTag + ' · 核对你刚才说的和它对不对得上';
        zhLineBig();
        const row = el('div');
        row.style.cssText = 'display:flex;gap:10px;justify-content:center;margin-top:12px;flex-wrap:wrap;';
        const okB = el('button', 'primary-button', '✓ 我说对了');
        okB.type = 'button';
        okB.addEventListener('click', () => {
          emitSnapshot(w, true);
          sess.encPullOk = (sess.encPullOk || 0) + 1;
          if (sess.encPullOk >= 2) finishEncodeV69(w, true);
          else { sess.encSub = 'ask'; renderCard(); }
        });
        const noB = el('button', 'outline-button', '✗ 没说对 / 说错了');
        noB.type = 'button';
        noB.addEventListener('click', () => {
          emitSnapshot(w, false);
          sess.encPullOk = 0;
          sess.encPullRounds = (sess.encPullRounds || 0) + 1;
          if (sess.encPullRounds >= 2) finishEncodeV69(w, false);
          else { sess.encSub = 'restudy'; renderCard(); }
        });
        row.appendChild(okB);
        row.appendChild(noB);
        holder.appendChild(row);
      } else {
        prompt.textContent = stepTag + ' · 没提取出来：再看一遍，记牢了重新提取';
        zhLineBig();
        const qi = resetQueueFind(w.en);
        const anc = (qi >= 0 && db.resetQueue[qi].anchor) || assocV67(w.en) || anchorV66(w);
        if (anc) { const aLine = el('div', 'encode-anchor', '锚点：' + anc); aLine.style.cssText = 'font-size:15px;line-height:1.6;margin:8px 0;color:#2ca58d;font-weight:600;'; holder.appendChild(aLine); }
        holder.appendChild(nextBtn('记住了，重新提取 →', () => { sess.encSub = 'ask'; renderCard(); }));
      }
      area.appendChild(holder);
    }
  }
  function finishEncodeV69(w, ok) {
    markEncoded(w);
    setCell(w.id, ok ? 2 : 1);
    const fb = $('#study-feedback');
    if (ok) {
      fb.textContent = '✓ 两次都无提示提取出来了，首编码完成。';
    } else {
      addToResetQueue(w, 'encode');
      fb.textContent = '这个词提取两次都没过，先放进重置队列，改天单练——编码先到这，下一关还会再见。';
    }
    fb.className = 'study-feedback';
    setTimeout(nextCard, 1400);
  }

  /* ---- 判定与调度 ---- */
  // v56 重试上限：同一会话里同一词错满 2 次 → 移出本批、进重置队列
  // （带一句话区分锚点，每天最多 5 个重置词、每批最多混入 1 个）。
  // 返回 true 表示本词已被移出本批。
  function noteWrongInSession(w) {
    sess.wrongCount = sess.wrongCount || {};
    sess.wrongCount[w.id] = (sess.wrongCount[w.id] || 0) + 1;
    if (sess.wrongCount[w.id] >= 2) {
      // v63：只删未来出现，保留当前位——旧写法连当前位一起删会让 nextCard 跳过下一个词
      sess.queue = (sess.queue || []).filter((id, i) => i <= sess.pos || id !== w.id);
      addToResetQueue(w, 'retry');
      return true;
    }
    return false;
  }

  function grade(w, ok, anchor, target, hold, opts) {
    refreshSoundBtn();
    // v65 模糊自评：不算答对、不记过遍、不推进阶段，单独计数。
    const isFuzzy = !!(opts && opts.fuzzy);
    noteBatchScore(ok, isFuzzy); channelV67(w, ok && !isFuzzy, isFuzzy, Math.max(0, Date.now() - (sess.cardAt || Date.now()))); // v67 三通道+反应时+错因 // v64/v65：所有计分题统一计一次（选择/拼写/听音/闪卡/造句）
    // ★ PREVIEW 结算：本批每词对错计数（只活在本次会话里，不写服务器）
    sess.batchStats = sess.batchStats || {};
    const bs = sess.batchStats[w.id] = sess.batchStats[w.id] || { right: 0, wrong: 0, fuzzy: 0 };
    if (isFuzzy) bs.fuzzy = (bs.fuzzy || 0) + 1; // v65：模糊单独标，不进答对/答错
    else if (ok) bs.right++; else bs.wrong++;
    // ★ v33（2026-11-27 用户要求）：答错一律停在揭晓界面，不再自动跳下一词
    //   ——等用户点「知道了，下一词」按钮 / 按 Enter / 空格 / 手柄 A 才前进
    //   （复用选择题选错已有的 awaitingNext 机制）。答对的前进节奏不变；
    //   选择题选错与「不会」本来就传 hold=true，不受此段影响。
    if (!ok && !isFuzzy && !hold) {
      sess.awaitingNext = true;
      sess.wrongHold = true;
      setDontKnowLabel('next');
      hold = true;
    }
    // ★ v22（2026-11-14）：先选后默第一轮只热身、不判分——选择题测的是
    //   「认得出」不是「记得住」，第一轮答得再好也不许动 SRS（stage/due/
    //   hist/seen 一律不写），只记本轮对错计数供界面反馈；
    //   过不过关完全由第二轮拼写（全词集）的 grade() 决定。
    // ★ v24（2026-11-20）：推广到全站——选择、听音两种模式在任何会话里
    //   都只算热身，永不判过关；过关只认拼写（无选项默写）和闪卡自评。
    // v56：热身段只剩 1~4 关（选择题已不是关卡；终检关 5/6 判分）。
    if (sess.mode === 'choice' || sess.mode === 'listen' || (sess.stage >= 1 && sess.stage <= 4)) {
      // v63 两遍隔开：第一遍对只记 1 格、隔 ≥5 个词再第二遍，第二遍对才满格
      // 过关（记录 pass:true 才算关卡过关）；答错清零、回队列同样隔开。
      // v65 模糊不算过遍：不设 needRight、不加格（已有第一遍格保留）。needRight 复用连对持久化。
      const prevPass = sess.needRight[w.id] || 0;
      const passDone = ok && !isFuzzy && prevPass >= 1;
      const spentW = Math.max(0, Date.now() - (sess.cardAt || Date.now()));
      sess.log.push({ en: w.en, ok: !!ok && !isFuzzy, fuzzy: isFuzzy || undefined, ms: spentW });
      emitRecord(w, ok && !isFuzzy, { pass: passDone, fuzzy: isFuzzy || undefined });
      recordAnswer(ok && !isFuzzy);
      markToday(w.id);
      // ★ 2026-12-05 用户定版：第 2、3 关答完后固定播一遍英文读音（对错
      //   都播，关卡策略，不看 tts 设置——这两关原本被发音门控压得几乎
      //   全程无声，第 3 关更是完全没声音）。v56：第 3 关就是听音识义，
      //   题面音频之外再播一遍英文即本句；旧第 5 关条款随之作废。
      //   用户追加：第 1、2 关答错时再多播一遍英文（等当前一遍播完再播，
      //   见 replayEnAfterCurrent）——第 1 关靠它补上答后发音，第 2 关
      //   则在答后一遍之外再加一遍。
      if (sess.stage === 2 || sess.stage === 3) speak(w.en);
      if (!ok && !isFuzzy && (sess.stage === 1 || sess.stage === 2)) replayEnAfterCurrent(w);
      if (isFuzzy) {
        // v65：已有第一遍格保留不清零，本次不算第二遍过关；回队尾隔开再测。
        if (prevPass >= 1) setCell(w.id, 1);
        requeueSpaced(w.id);
        flash('fuzzy', '模糊不算过，隔几个词再测，明天再见', anchor);
      } else if (ok) {
        if (ttsWhen('onAnswer') && !pronGated()) speakAuto(w.en);
        if (passDone) {
          delete sess.needRight[w.id];
          setCell(w.id, 2); // v63：第二遍对，满格过关
          flash('good', '正确 ✦ 第二遍过关', anchor);
        } else {
          sess.needRight[w.id] = 1;
          setCell(w.id, 1); // v63：第一遍对，只记 1 格
          requeueSpaced(w.id); // 隔至少 5 个词再来第二遍
          flash('good', '正确 ✦ 第一遍对，隔几个词第二遍', anchor);
        }
        Particles.burst(...centerOf(anchor), 'ok');
      } else {
        if ((db.settings.tts || 'onStart') === 'onWrong' && !pronGated()) speakWrong(w);
        // v56 重试上限：本会话同一词错满 2 次 → 移出本批、进重置队列（带锚点）。
        sess.needRight[w.id] = 0; // v63：答错两遍清零
        setCell(w.id, 0);         // v63：已记的 1 格扣回
        const droppedWarm = noteWrongInSession(w);
        if (!droppedWarm) requeueSpaced(w.id); // v63：答错回队列同样隔开
        if (droppedWarm) {
          flash('bad', '这个词本批已错 2 次，先放进重置队列（带区分锚点），改天单练 —— 正确答案：' + w.en + '（' + w.zh + '）' + rescueV68(w), anchor);
        } else flash('bad', hold
          ? (target ? '记住它：' + (assocV67(w.en)?'你的画面：'+assocV67(w.en)+' · ':'') + (target !== w.en ? w.en + ' — ' + target : target) : '记住高亮的那一项')
          : (target ? '正确答案：' + (target !== w.en ? w.en + ' — ' + target : target) : '答案见高亮项') + rescueV68(w), anchor);
        showPostAnswerV72(w); // v72 解析区：画面优先 / 没画面给求画面按钮 / 错点殿后（答后才渲染）
        const cardW = $('#study-card-body');
        if (cardW) {
          cardW.classList.remove('shake');
          void cardW.offsetWidth;
          cardW.classList.add('shake');
        }
        Particles.burst(...centerOf(anchor || cardW), 'bad');
      }
      persistStreak(w); // v63：第一遍进度落快照，刷新/重进接着第二遍
      renderStudyScore();
      if (!hold) setTimeout(nextCard, (ok || isFuzzy) ? (sess._infoHold ? 1500 : 760) : 1500);
      return;
    }
    const m = srsOf(w);
    m.seen++;
    // v56 新词净流入：seen 0→1 记为当日新流入 1 个（按天汇总，供统计页用）。
    if (m.seen === 1) {
      const tk = todayKey();
      db.stats.newByDay = db.stats.newByDay || {};
      db.stats.newByDay[tk] = (db.stats.newByDay[tk] || 0) + 1;
    }
    m.last = Date.now();
    // 每个词按「模式」分别记账（多轮/多模式学习数据）
    m.byMode = m.byMode || {};
    const bm = m.byMode[sess.mode] = m.byMode[sess.mode] || { seen: 0, right: 0 };
    bm.seen++;
    if (ok && !isFuzzy) bm.right++;
    const spent = Math.max(0, Date.now() - (sess.cardAt || Date.now()));
    bm.ms = (bm.ms || 0) + spent;
    bm.maxMs = Math.max(bm.maxMs || 0, spent);
    if (!ok && !isFuzzy) bm.wrong = (bm.wrong || 0) + 1;
    if (isFuzzy) bm.fuzzy = (bm.fuzzy || 0) + 1;
    m.hist = m.hist || [];
    m.hist.push({ t: Date.now(), mode: sess.mode, dir: sess.dir, ok: !!ok && !isFuzzy, fuzzy: isFuzzy || undefined, ms: spent });
    if (m.hist.length > 40) m.hist = m.hist.slice(-40);
    m.lastMode = sess.mode;
    sess.log.push({ en: w.en, ok: !!ok && !isFuzzy, fuzzy: isFuzzy || undefined, ms: spent });
    markToday(w.id);
    // 闪卡/造句是自评，一次就算过；拼写需要连对 2 次（旧版描述过但没实现）
    const required = (sess.mode === 'card' || sess.mode === 'sentence') ? 1 : 2;
    let recAdv = false, recReset = 0, recLapse = false, recFuzzy = false;

    if (isFuzzy) {
      // v65 终检模糊：不推进 SRS stage、不记过遍，复习间隔减半（至少明天）；
      // 已有第一遍格保留，词回队尾隔开再测。
      recFuzzy = true;
      const curDays = INTERVALS[Math.min(m.stage, INTERVALS.length - 1)] || 1;
      m.due = Date.now() + Math.max(1, curDays / 2) * DAY;
      if ((sess.needRight[w.id] || 0) >= 1) setCell(w.id, 1);
      requeueSpaced(w.id);
      if (ttsWhen('onAnswer') && !pronGated()) speakAuto(w.en);
      flash('fuzzy', '模糊不算过，隔几个词再测，明天再见', anchor);
      setTimeout(nextCard, sess._infoHold ? 1500 : 760);
    } else if (ok) {
      m.right++;
      m.streak = (m.streak || 0) + 1;
      const need = (sess.needRight[w.id] || 0) + 1;
      const cleared = need >= required;
      if (cleared) {
        delete sess.needRight[w.id];
        sess.masteredThis.add(w.id);
        m.stage = Math.min(INTERVALS.length - 1, m.stage + 1);
        m.due = Date.now() + INTERVALS[m.stage] * DAY;
        m.rounds = (m.rounds || 0) + 1;
        recAdv = true;
        // v56：终检过关的词从重置队列毕业（不再单练）。
        if (resetQueueFind(w.en) >= 0) removeFromResetQueue(w.en);
      } else {
        sess.needRight[w.id] = need;
        requeueSpaced(w.id);                // v63：隔至少 5 个词再答第二遍
      }
      setCell(w.id, cleared ? 2 : 1); // v60：首对 +1 格，过关补满 2 格
      // 答完就响（答对也响）
      if (ttsWhen('onAnswer') && !pronGated()) speakAuto(w.en);
      flash('good', cleared ? '正确 ✦' : '正确 ✦ 第一遍对，隔几个词第二遍过关', anchor);
      Particles.burst(...centerOf(anchor), 'ok');
      setTimeout(nextCard, sess._infoHold ? 1500 : (cleared ? 430 : 760));
    } else {
      m.wrong++;
      m.streak = 0;
      // ★ v35：答错只退一级，不再清零（due 仍设为现在：本会话回插重练、明天到期可考）
      const stageBefore = m.stage;
      m.stage = Math.max(0, m.stage - 1);
      recReset = stageBefore - m.stage;
      recLapse = true;
      // 答错时响
      if ((db.settings.tts || 'onStart') === 'onWrong' && !pronGated()) speakWrong(w);
      m.due = Date.now();
      sess.needRight[w.id] = 0;
      setCell(w.id, 0); // v60：答错连对清零，已加的 1 格扣回
      // v56 重试上限：本会话同一词错满 2 次 → 移出本批、进重置队列（带锚点）。
      const dropped = noteWrongInSession(w);
      if (!dropped) requeueSpaced(w.id);  // v63：答错回队列同样隔至少 5 个词（剩余不足时隔尽可能多）
      // ★ v34：掉队明示——答错到回插上限的词不再静默消失：停在揭晓界面
      //   （推进走 v33 的 wrongHold：点「知道了，下一词」才继续），把正确
      //   拼写和中文意思讲明，并告诉用户这个词进了重置队列、改天带锚点单练。
      if (dropped) {
        const anc = anchorFor(w);
        flash('bad', '这个词本批已错 2 次，先放进重置队列，改天带锚点单练 —— 正确答案：' + w.en + '（' + w.zh + '）' + (anc ? ' · 锚点：' + anc : '') + rescueV68(w), anchor);
      } else {
        flash('bad', hold
          ? (target ? '记住它：' + (assocV67(w.en)?'你的画面：'+assocV67(w.en)+' · ':'') + (target !== w.en ? w.en + ' — ' + target : target) : '记住高亮的那一项')
          : (target ? '正确答案：' + (target !== w.en ? w.en + ' — ' + target : target) : '答案见高亮项') + rescueV68(w), anchor);
      }
      showPostAnswerV72(w); // v72 解析区：画面优先 / 没画面给求画面按钮 / 错点殿后（答后才渲染）
      const card = $('#study-card-body');
      if (card) {
        card.classList.remove('shake');
        void card.offsetWidth;
        card.classList.add('shake');
      }
      Particles.burst(...centerOf(anchor || card), 'bad');
      if (!hold) setTimeout(nextCard, 1500);
    }

    recordAnswer(ok && !isFuzzy);
    bumpStreak();
    emitRecord(w, ok && !isFuzzy, { adv: recAdv || undefined, reset: recReset || undefined, lapse: recLapse || undefined, fuzzy: recFuzzy || undefined });
    persistStreak(w);   // ★ v34：连对进度即时落快照（随下面的 save() 一起落盘）
    save();
    // Throttled mid-session upload: quitting mid-session still sends every word to the server
    const nowUp = Date.now();
    if (nowUp - (sess.lastUploadAt || 0) >= 20000) {
      sess.lastUploadAt = nowUp;
      syncProgressNow(false);
    }
    renderStudyScore();
  }

  function centerOf(node) {
    if (!node || !node.getBoundingClientRect) return [window.innerWidth / 2, window.innerHeight / 2];
    const r = node.getBoundingClientRect();
    return [r.left + r.width / 2, r.top + r.height / 2];
  }

  function flash(kind, text, anchor) {
    const fb = $('#study-feedback');
    if (!fb) return;
    fb.textContent = text;
    fb.className = 'study-feedback ' + kind;
  }
  function fbInfo(text) {
    const fb = $('#study-feedback');
    if (!fb) return;
    fb.textContent = text;
    fb.className = 'study-feedback info';
  }

  /* ---- 「不会」：不猜，直接看答案，看完自己点下一词 ---- */
  function setDontKnowLabel(mode) {
    const btn = $('#dont-know');
    if (!btn) return;
    const label = btn.querySelector('span');
    const key = btn.querySelector('em');
    if (mode === 'next') {
      btn.classList.add('is-next');
      if (label) label.textContent = '知道了，下一词';
      if (key) key.textContent = 'Enter';
    } else {
      btn.classList.remove('is-next');
      if (label) label.textContent = '不会，直接看答案';
      if (key) key.textContent = '按 0';
    }
  }

  function dontKnow() {
    if (!sess.active) return;
    if (sess.awaitingNext) { sess.awaitingNext = false; nextCard(); return; }
    if (sess.locked) return;
    const w = byId(sess.queue[sess.pos]);
    if (!w) return;

    const zhToEn = sess.dir === 'zh2en';
    let answer = zhToEn ? w.en : w.zh;
    let correct = null;
    if (sess.mode === 'listen') { answer = w.zh; correct = w.zh; }
    else if (sess.mode === 'choice') { correct = answer; }

    sess.locked = true;
    sess.revealed = true;
    sess.awaitingNext = true;
    setDontKnowLabel('next');

    if (correct) {
      $$('.choice-btn').forEach((x) => {
        if (x.textContent === correct) x.classList.add('right');
        else x.classList.add('dim');
      });
    }
    if (sess.mode === 'spell') {
      const inp = $('#answer-input');
      if (inp) { inp.classList.add('bad'); try { inp.blur(); } catch (e) {} }
    }
    if (sess.mode === 'card') {
      const card = $('.flash-card');
      if (card) card.classList.add('flipped');
      const acts = $('.flash-actions');
      if (acts) acts.hidden = false;
    }
    const phon = $('#study-phonetic');
    if (phon) phon.textContent = w.phonetic || '';
    grade(w, false, null, answer, true);
  }

  function nextCard() {
    if (!sess.active) return;
    sess._infoHold = false; // v56 修复（Claude 审查 Finding 2c）：_infoHold 只影响当前词的自动推进延迟，下一词不再沿用 1500ms
    sess.pos++;
    if (sess.pos >= sess.queue.length) return finishSession();
    renderCard();
  }

  function finishSession() {
    const mins = Math.max(0, Math.round((Date.now() - sess.startedAt) / 60000));
    addMinutes(mins);
    try {
      const log = sess.log || [];
      const avg = log.length ? +(log.reduce((a, x) => a + (x.ms || 0), 0) / log.length / 1000).toFixed(1) : 0;
      db.pendingSync = db.pendingSync || [];
      db.pendingSync.push({
        date: new Date().toISOString(),
        mode: sess.mode, dir: sess.dir,
        total: log.length, right: log.filter((x) => x.ok).length,
        fuzzy: log.filter((x) => x.fuzzy).length,
        wrong: log.filter((x) => !x.ok && !x.fuzzy).length,
        minutes: mins, avgSec: avg,
        words: log.slice(0, 80)
      });
      if (db.pendingSync.length > 30) db.pendingSync = db.pendingSync.slice(-30);
      save();
      flushSync();
      syncProgressNow(false);
    } catch (e) { console.warn('[sync]', e); }
    const done = sess.asked;
    const acc = done ? Math.round((sess.right / done) * 100) : 0;

    $('#study-progress-bar').style.width = '100%';
    $('#study-card-body').hidden = true;
    const res = $('#study-result');
    res.hidden = false;

    $('#result-title').textContent = acc >= 90 ? '非常稳，继续保持' : acc >= 70 ? '不错的节奏' : acc >= 40 ? '在路上了，别急' : '前几步总是最难的';
    $('#res-count').textContent = sess.stage ? (sess.roundIds || []).length : sess.masteredThis.size;
    $('#res-accuracy').textContent = acc + '%';
    $('#res-time').textContent = mins < 1 ? Math.max(5, Math.round((Date.now() - sess.startedAt) / 1000)) + 's' : mins + 'min';
    // ★ PREVIEW 结算页：本批每词对错次数，错词标红 + 只重练错词
    (function renderBatchWordlist() {
      const wl = $('#result-wordlist');
      const rows = $('#result-wordlist-rows');
      if (!wl || !rows) return;
      const stats = sess.batchStats || {};
      const entries = Object.keys(stats)
        .map((id) => ({ w: byId(id), s: stats[id] }))
        .filter((x) => x.w && (x.s.right || x.s.wrong || x.s.fuzzy));
      if (!entries.length) { wl.hidden = true; return; }
      wl.hidden = false;
      rows.textContent = '';
      entries.forEach((x) => {
        const row = el('div', 'result-word-row' + (x.s.wrong > 0 ? ' has-wrong' : ''));
        row.appendChild(el('span', 'rw-en', x.w.en));
        row.appendChild(el('span', 'rw-zh', primaryGloss(x.w.zh) || x.w.zh));
        row.appendChild(el('span', 'rw-count', '✓' + x.s.right + (x.s.fuzzy ? ' ～' + x.s.fuzzy : '') + '  ✗' + x.s.wrong));
        rows.appendChild(row);
      });
      const wo = $('#res-wrong-only');
      const wrongIds = entries.filter((x) => x.s.wrong > 0).map((x) => x.w.id);
      if (wo) {
        wo.hidden = wrongIds.length === 0;
        wo.onclick = () => {
          const words = wrongIds.map((id) => byId(id)).filter(Boolean);
          if (words.length) startSession(words, sess.mode, sess.dir);
        };
      }
    })();
    $('#result-badge').textContent = acc >= 80 ? '★' : acc >= 50 ? '✦' : '↻';
    const NEXT = { card: 'spell', spell: 'listen', listen: 'choice', choice: 'spell', sentence: 'card', encode: 'card' };
    const MN3 = { card: '闪卡', choice: '选择', spell: '拼写', listen: '听音', sentence: '造句', encode: '编码' };
    const tip = $('#result-next-tip');
    if (tip) tip.textContent = `上一轮：${MN3[sess.mode] || sess.mode} · 建议下一轮：${MN3[NEXT[sess.mode]] || '拼写'}`;
    if (tip && (sess.mode === 'choice' || sess.mode === 'listen')) {
      tip.textContent = '本轮是热身：选择/听音只算眼熟，不算过关。点「拼写」把这批词默写过关。';
    }
    const rdir = $('#result-dir');
    if (rdir) rdir.textContent = sess.dir === 'zh2en' ? '中 → 英' : '英 → 中';

    if (sess.stage) {
      const tipEl = $('#result-next-tip');
      if (tipEl) {
        if (ladderDone()) tipEl.textContent = '今日闯关全部过完 🎉';
        else {
          const bi = batchInfo();
          if (bi && bi.complete) tipEl.textContent = '这一批 ' + bi.ens.length + ' 词全部过关 🎉 点「下一批」继续，或回关卡图。';
          else { const nx = nextStageToPlay(); tipEl.textContent = nx ? '本关结束 —— 点下面「下一关」接着打，或回关卡图自己选一关。' : '本关结束。'; }
        }
      }
      // v30：结算页直接给「下一关」大按钮 + 「回关卡图」，不用再回首页找关卡行
      const nsBtn = $('#res-next-stage');
      const mapBtn = $('#res-stage-map');
      if (mapBtn) mapBtn.hidden = false;
      if (nsBtn) {
        const bi3 = batchInfo();
        if (ladderDone()) nsBtn.hidden = true;
        else if (bi3 && bi3.complete) {
          nsBtn.hidden = false;
          nsBtn.dataset.stage = '';
          nsBtn.textContent = '开始下一批 →';
        } else {
          const nx3 = nextStageToPlay();
          if (nx3) {
            nsBtn.hidden = false;
            nsBtn.dataset.stage = String(nx3);
            nsBtn.textContent = '下一关：第 ' + nx3 + ' 关 · ' + STAGES[nx3].name + ' →';
          } else nsBtn.hidden = true;
        }
      }
    } else {
      const nsBtn2 = $('#res-next-stage');
      const mapBtn2 = $('#res-stage-map');
      if (nsBtn2) nsBtn2.hidden = true;
      if (mapBtn2) mapBtn2.hidden = true;
    }

    // 结算撒花
    Particles.burst(window.innerWidth / 2, window.innerHeight * 0.22, 'star');
    setTimeout(() => Particles.burst(window.innerWidth * 0.32, window.innerHeight * 0.3, 'star'), 180);
    setTimeout(() => Particles.burst(window.innerWidth * 0.68, window.innerHeight * 0.3, 'star'), 340);

    sess.active = false;
    renderOverview();
    renderLibrary();
    try { renderLadder(); } catch (e) {}

    // v73：第 2 关 R 级选择认读段结束 → 自动衔接 P 级闪卡段（仍是第 2 关）。
    if (sess.stage === 2 && sess.mode === 'choice' && stage2PendingP && stage2PendingP.length) {
      const cleared2 = ladderCleared();
      const pLeft = stage2PendingP.filter((w) => !stageDoneFor(w, 2, cleared2));
      stage2PendingP = null;
      if (pLeft.length) {
        toast('R 级认读完成，继续第 2 关 P 级闪卡（' + pLeft.length + ' 词）');
        sess._stagePreset = 2;
        startSession(pLeft, 'card', 'zh2en');
        return;
      }
    }
    // v56：编码会话结束，自动衔接它要带去的那一关（不展示编码结算屏）。
    if (sess.mode === 'encode' && sess.afterEncode) {
      const after = sess.afterEncode;
      sess.afterEncode = null;
      if (after.type === 'stage') {
        toast('编码完成，进入第 ' + after.stage + ' 关');
        startStage(after.stage);
        return;
      }
      if (after.type === 'flow') {
        // 编码是先选后默第 1 轮的前置：回到 flow，第 1 轮认读继续。
        toast('编码完成，进入第 1 轮认读');
        const set2 = (flow && flow.setIds || []).map((id) => byId(id)).filter(Boolean);
        if (set2.length) { startSession(set2, 'card', 'en2zh'); return; }
      }
    }
    // v56 先选后默：第一轮（认读）结束自动衔接第二轮（只拼 P 级词）。
    //   同一个 JS 任务内直接 startSession，不会闪出结果屏。
    //   R 级词第 1 轮认读过关即完成，不进拼写轮。
    if (flow && flow.round === 1) {
      const round2 = flow.setIds.map((id) => byId(id)).filter((w) => w && tierOf(w) === 'P');
      flow.round = 2;
      if (round2.length) {
        toast('第一轮认读完成，第二轮拼写 ' + round2.length + ' 个 P 级词（R 级词已完成）');
        startSession(round2, 'spell', 'zh2en');
        return;
      }
      flow = null;   // 没有 P 级词，一条龙提前走完
    } else if (flow && flow.round === 2) {
      // ★ v23（2026-11-20）一条龙第三轮：第二轮拼写里错过的 P 级词立刻回炉，
      //   只拼这一小批错词；本轮内只要错过一次就算进回炉名单（log 里有 !ok 记录）。
      const wrongEns = new Set((sess.log || []).filter((x) => !x.ok).map((x) => x.en));
      const redo = flow.setIds.map((id) => byId(id)).filter((w) => w && wrongEns.has(w.en));
      if (redo.length) {
        flow.round = 3;
        toast('第三轮：错词回炉 ' + redo.length + ' 词，再拼一遍');
        startSession(redo, 'spell', 'zh2en');
        return;
      }
      flow = null;   // 第二轮全对，一条龙提前走完
    } else if (flow) {
      flow = null;   // 第三轮结束，一条龙走完
    }
  }

  /* ------------------------------------------------------------------ *
   * 13. 学习浮层事件
   * ------------------------------------------------------------------ */
  $('#story-group-btn') && $('#story-group-btn').addEventListener('click', () => { startStoryGroupV68(); });
  $('#start-session') && $('#start-session').addEventListener('click', () => {
    // ★ v28：主按钮进闯关阶梯——从今天还没过的第一关开始；
    //   阶梯没有词时退回普通混合队列。
    const k = nextStageToPlay();
    if (k) startStage(k);
    else if (ladderDone()) toast('今天的闯关全部过完了 🎉');
    else if (batchInfo() && batchInfo().complete) {
      // ★ v36 (2026-11-28)：本批过关后主按钮直接切下一批开打——与结算页
      //   「开始下一批」、闯关区「再来一批」同一逻辑（cutBatch → startStage）。
      //   旧版只弹提示让用户自己去下面找闯关区；用户点主按钮就是要继续，
      //   挡在这里只会让人以为网站坏了。
      cutBatch();
      try { renderLadder(); } catch (e) {}
      const nk = nextStageToPlay();
      if (nk) startStage(nk);
      else toast('今天没有更多词了 🎉');
    }
    else startSession(buildQueue());
  });
  $('#plan-new') && $('#plan-new').addEventListener('click', () => {
    const fresh = db.words.filter(isNew).filter(levelOk);
    if (!fresh.length) return toast('新词都学过了，去「智能复习」巩固一下吧');
    startSession(fresh.slice(0, db.settings.size), 'spell', 'zh2en');
  });
  $('#plan-review') && $('#plan-review').addEventListener('click', () => {
    const due = db.words.filter(isDueReview);
    if (!due.length) return toast('目前没有到期的单词，去学点新词吧');
    startSession(due, 'spell', 'zh2en');
  });
  $('#plan-wrong') && $('#plan-wrong').addEventListener('click', () => {
    const wrong = db.words.filter((w) => srsOf(w).wrong > 0);
    if (!wrong.length) return toast('还没有错词，保持住');
    startSession(wrong, 'spell', 'zh2en');
  });
  $('#plan-listen') && $('#plan-listen').addEventListener('click', () => startSession(dueWordsOrAll(), 'listen'));
  $('#plan-flow') && $('#plan-flow').addEventListener('click', () => {
    const k = nextStageToPlay();
    if (k) startStage(k);
    else if (batchInfo() && batchInfo().complete && !ladderDone()) {
      // ★ v36：同主按钮——本批过关就直接切下一批开打，不再只弹提示。
      cutBatch();
      try { renderLadder(); } catch (e) {}
      const nk = nextStageToPlay();
      if (nk) startStage(nk);
      else toast('今天没有更多词了 🎉');
    }
    else toast(ladderDone() ? '今天的闯关全部过完了 🎉' : '今天没有待闯关的词，去学点新词吧');
  });

  /* ---- 每日单词数（主页可改） ---- */
  function syncDailySize() {
    const size = clamp(+db.settings.size || 20, 1, 200);
    $$('.size-chip').forEach((c) => c.classList.toggle('active', Number(c.dataset.size) === size));
    const inp = $('#size-input');
    if (inp && document.activeElement !== inp) inp.value = size;
  }
  function setDailySize(n, silent) {
    const v = Math.round(Number(n));
    if (!isFinite(v)) { syncDailySize(); return; }
    const size = clamp(v, 1, 200);
    if (db.settings.size !== size) { db.settings.size = size; save(); }
    syncDailySize();
    try { renderOverview(); } catch (e) {}
    if (!silent) toast('每日单词数已设为 ' + size + ' 个');
  }
  $$('.size-chip').forEach((c) => c.addEventListener('click', () => setDailySize(c.dataset.size)));
  const sizeInputEl = $('#size-input');
  if (sizeInputEl) {
    sizeInputEl.addEventListener('change', () => setDailySize(sizeInputEl.value));
    sizeInputEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); setDailySize(sizeInputEl.value); sizeInputEl.blur(); }
    });
  }

  /* ---- 语音设置（主页「语音」组） ---- */
  function syncVoiceUI() {
    const on = voiceOn();
    $$('#voice-chips .size-chip').forEach((c) => c.classList.toggle('active', (c.dataset.voice === 'on') === on));
    const when = (db.settings && db.settings.tts) || 'onStart';
    $$('#voice-when-chips .size-chip').forEach((c) => c.classList.toggle('active', c.dataset.when === when));
    $$('#voice-reps-chips .size-chip').forEach((c) => c.classList.toggle('active', Number(c.dataset.reps) === voiceReps()));
    const note = $('#voice-legacy-note');
    if (note) note.hidden = when !== 'onWrong';
    // 语音关时时机/遍数两组置灰（仍可点选，先设好再开语音）
    ['#voice-when-chips', '#voice-reps-chips'].forEach((sel) => {
      const box = $(sel);
      if (box) box.style.opacity = on ? '' : '0.45';
    });
  }
  $$('#voice-chips .size-chip').forEach((c) => c.addEventListener('click', () => {
    const on = c.dataset.voice === 'on';
    if (voiceOn() !== on) { db.settings.voice = on; save(); }
    syncVoiceUI();
    try { refreshSoundBtn(); } catch (e) {}
    toast(on ? '语音已开' : '语音已关：自动朗读与手动点读都静音');
  }));
  $$('#voice-when-chips .size-chip').forEach((c) => c.addEventListener('click', () => {
    if (db.settings.tts !== c.dataset.when) { db.settings.tts = c.dataset.when; save(); }
    syncVoiceUI();
    toast({ onStart: '朗读时机：出题时读', onAnswer: '朗读时机：答完后读', both: '朗读时机：出题时和答完后都读' }[c.dataset.when] || '朗读时机已更新');
  }));
  $$('#voice-reps-chips .size-chip').forEach((c) => c.addEventListener('click', () => {
    const r = Number(c.dataset.reps) === 2 ? 2 : 1;
    if (voiceReps() !== r) { db.settings.ttsReps = r; save(); }
    syncVoiceUI();
    toast('自动朗读遍数：' + r + ' 遍');
  }));
  syncVoiceUI();
  $('#lib-study') && $('#lib-study').addEventListener('click', () => startSession(buildQueue()));
  $('#curve-study') && $('#curve-study').addEventListener('click', () => {
    const due = db.words.filter(isDueReview);
    if (!due.length) return toast('目前没有到期的词，去「今日词表」换种方式复习吧');
    startSession(due, 'spell', 'zh2en');
  });

  /** 到期复习词优先，不足则补新词，最后兜底全部 */
  function buildQueue() {
    const due = db.words.filter(isDueReview);
    const fresh = db.words.filter(isNew).filter(levelOk);
    if (due.length) return due.concat(fresh.slice(0, Math.max(0, db.settings.size - due.length)));
    if (fresh.length) return fresh.slice(0, db.settings.size);
    return db.words;
  }

  /* ---- 先选后默（2026-11-14）：第一轮选择，第二轮拼写 ---- */
  const FLOW_NEW_COUNT = 5; // v66 门控后 5/天   // v55：固定每日计划：每天 30 个新词（四级 2027-06-12 前学完 3799 词，2027-04-15 前学完新词，5-6 月留给阅读/语法/听力/写作）
  let flow = null;             // { setIds, newIds:Set, round }，流程进行中才非空

  /** 先选后默词集：全部到期复习词 + 30 个新词。
   *  与 buildQueue 同样的到期/新词判定（isDueReview / isNew）与到期优先顺序；
   *  区别：buildQueue 把「到期 + 新词」总数卡在 settings.size，
   *  这里按固定计划取到期全部 + 30 个新词。 */
  function buildFlowQueue() {
    const due = db.words.filter(isDueReview);
    const fresh = db.words.filter(isNew).filter(levelOk);
    return due.concat(freqSort(fresh).slice(0, newWordsToday())); // v66
  }

  /** 第一轮：选择模式、英→中，走完整词集；结束时 finishSession 自动衔接第二轮 */
  // v56 先选后默（改）：第 1 轮不再是选择题——新词先 6 步编码，
  // 再全词集闪卡认读（英→汉）；第 2 轮只拼 P 级词（R 级不要求拼写）；
  // 第 3 轮回炉第 2 轮错过的 P 级词。选择题只在编码第 6 步做 1 道快照。
  function startSelectSpellFlow() {
    const set = buildFlowQueue();
    if (!set.length) return toast('词库是空的，先导入一些单词');
    flow = {
      setIds: set.map((w) => w.id),
      newIds: new Set(set.filter(isNew).map((w) => w.id)),
      round: 1
    };
    const fresh = set.filter((w) => isNew(w) && !encodedToday(w.en));
    if (fresh.length && startEncodeSession(fresh, { type: 'flow' })) return;
    startSession(set, 'card', 'en2zh');
  }

  function dueWordsOrAll() {
    const due = db.words.filter(isDueReview);
    if (due.length) return due;
    const today = todayIds().map((id) => byId(id)).filter(Boolean);
    return today.length ? today : db.words;
  }

  // 站内确认弹窗（替代原生 confirm：原生弹窗冻结页面，手柄够不着、轮询也停）
  let scOpen = false;
  let scCallback = null;
  function ensureSiteConfirm() {
    if (document.getElementById('site-confirm')) return;
    const wrap = document.createElement('div');
    wrap.id = 'site-confirm';
    wrap.style.cssText = 'position:fixed;inset:0;z-index:9999;background:rgba(20,24,40,.45);display:none;align-items:flex-start;justify-content:center;padding-top:12vh;';
    wrap.innerHTML = '<div style="background:#fff;color:#17203a;border-radius:18px;box-shadow:0 18px 50px rgba(10,15,40,.35);padding:22px 22px 16px;max-width:92vw;width:430px;">'
      + '<div style="font-size:14px;color:#5b6b8c;margin-bottom:6px;">本站显示</div>'
      + '<div id="sc-msg" style="font-size:17px;margin-bottom:18px;">确定要离开吗？</div>'
      + '<div style="display:flex;gap:10px;justify-content:flex-end;">'
      + '<button id="sc-cancel" type="button" style="border:0;border-radius:999px;padding:10px 22px;font-size:15px;background:#dff3d8;color:#205c1e;cursor:pointer;">取消</button>'
      + '<button id="sc-ok" type="button" style="border:0;border-radius:999px;padding:10px 22px;font-size:15px;background:#3d9e46;color:#fff;cursor:pointer;">确定</button>'
      + '</div></div>';
    document.body.appendChild(wrap);
    document.getElementById('sc-cancel').addEventListener('click', () => closeSiteConfirm(false));
    document.getElementById('sc-ok').addEventListener('click', () => closeSiteConfirm(true));
    wrap.addEventListener('click', (e) => { if (e.target === wrap) closeSiteConfirm(false); });
  }
  function siteConfirm(msg, onOk) {
    if (scOpen) return;
    ensureSiteConfirm();
    document.getElementById('sc-msg').textContent = msg;
    scCallback = onOk || null;
    scOpen = true;
    document.getElementById('site-confirm').style.display = 'flex';
    padIdx = 0;
    padPaint();
  }
  function closeSiteConfirm(ok) {
    const cb = scCallback;
    scCallback = null;
    scOpen = false;
    const box = document.getElementById('site-confirm');
    if (box) box.style.display = 'none';
    padIdx = -1;
    if (ok && cb) cb();
    padPaint();
  }

  $('#close-study') && $('#close-study').addEventListener('click', () => {
    if (sess.active && sess.asked > 0) { siteConfirm('本轮还没结束，确定要离开吗？', () => closeSession(false)); return; }
    closeSession(false);
  });

  $('#res-home') && $('#res-home').addEventListener('click', () => closeSession(true));
  // v30：结算页「下一关 →」——关掉本轮，直接进选关图认定的下一关；
  // 本批已打完时按钮变「开始下一批」，走切批流程。
  $('#res-next-stage') && $('#res-next-stage').addEventListener('click', () => {
    const btn = $('#res-next-stage');
    const nx = btn && btn.dataset ? (+btn.dataset.stage || 0) : 0;
    closeSession(true);
    if (nx) { startStage(nx); return; }
    cutBatch();
    try { renderLadder(); } catch (e) {}
    const k = nextStageToPlay();
    if (k) startStage(k);
    else toast('今天没有更多词了 🎉');
  });
  // v30：结算页「回关卡图」——关掉浮层并滚到选关图
  $('#res-stage-map') && $('#res-stage-map').addEventListener('click', () => {
    closeSession(true);
    const p = $('#ladder-panel');
    if (p) { try { p.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch (e) { try { p.scrollIntoView(); } catch (e2) {} } }
  });
  $$('[data-today-mode]').forEach((b) => b.addEventListener('click', () => {
    const ws = todayIds().map((id) => byId(id)).filter(Boolean);
    if (!ws.length) return toast('今天还没练词，先学一轮吧');
    startSession(ws, b.dataset.todayMode, db.settings.dir || 'en2zh');
  }));
  $('#today-dir') && $('#today-dir').addEventListener('click', () => {
    db.settings.dir = db.settings.dir === 'zh2en' ? 'en2zh' : 'zh2en';
    save();
    $('#today-dir').textContent = db.settings.dir === 'zh2en' ? '中 → 英' : '英 → 中';
  });
  $('#today-dir-page') && $('#today-dir-page').addEventListener('click', () => {
    db.settings.dir = db.settings.dir === 'zh2en' ? 'en2zh' : 'zh2en';
    save();
    const t = (db.settings.dir === 'zh2en') ? '中 → 英' : '英 → 中';
    const a = $('#today-dir'); if (a) a.textContent = t;
    const b = $('#today-dir-page'); if (b) b.textContent = t;
  });
  $('#today-clear-page') && $('#today-clear-page').addEventListener('click', () => {
    if (!confirm('清空今日词表？（不影响学习进度）')) return;
    db.today = { date: todayKey(), ids: [] };
    save();
    renderToday();
    renderTodayPage();
  });
  $('#today-clear') && $('#today-clear').addEventListener('click', () => {
    if (!confirm('清空今日词表？（不影响学习进度）')) return;
    db.today = { date: todayKey(), ids: [] };
    save();
    renderToday();
  });
  $('#sync-progress') && $('#sync-progress').addEventListener('click', () => { if (!DEMO) syncProgressNow(true); });
  $('#res-later') && $('#res-later').addEventListener('click', () => {
    const ids = (sess.roundIds || []).slice();
    if (!ids.length) return;
    db.deferred = db.deferred || [];
    db.deferred.unshift({ ids, mode: sess.mode, dir: sess.dir, at: Date.now() });
    if (db.deferred.length > 20) db.deferred.length = 20;
    save();
    closeSession(true);
    toast('已放进「稍后练」');
  });

  $('#res-again') && $('#res-again').addEventListener('click', () => {
    const mode = sess.mode, dir = sess.dir;
    startSession(dueWordsOrAll(), mode, dir);
  });



  function startSameWords(mode, dir) {
    const ids = (sess.roundIds || []).slice();
    const words = ids.map((id) => byId(id)).filter(Boolean);
    if (!words.length) return;
    startSession(words, mode, dir || sess.dir);
  }
  $$('.next-mode[data-mode]').forEach((b) => b.addEventListener('click', () => {
    startSameWords(b.dataset.mode, sess.dir);
  }));
  $('#result-dir') && $('#result-dir').addEventListener('click', () => {
    sess.dir = sess.dir === 'zh2en' ? 'en2zh' : 'zh2en';
    db.settings.dir = sess.dir;
    save();
    $('#result-dir').textContent = sess.dir === 'zh2en' ? '中 → 英' : '英 → 中';
  });

  $('#dont-know') && $('#dont-know').addEventListener('click', dontKnow);
  $('#big-sound') && $('#big-sound').addEventListener('click', () => {
    if (!sess.active) return;
    const w = byId(sess.queue[sess.pos]);
    if (w) speak(w.en, $('#big-sound'));
  });

  // 键盘
  document.addEventListener('keydown', (e) => {
    if (!sess.active) {
      if (e.key === 'Escape') {
        closeImport();
        $('#export-menu') && ($('#export-menu').hidden = true);
      }
      // 2026-12-07 用户要求：结算页按回车 = 点「下一关」（没有下一关时 = 再练一轮）
      if (e.key === 'Enter') {
        const res = $('#study-result');
        const tag0 = (e.target.tagName || '').toLowerCase();
        if (res && !res.hidden && tag0 !== 'input' && tag0 !== 'textarea') {
          const ns = $('#res-next-stage');
          const ag = $('#res-again');
          const btn = (ns && !ns.hidden) ? ns : ag;
          if (btn) { e.preventDefault(); btn.click(); }
        }
      }
      return;
    }
    const tag = (e.target.tagName || '').toLowerCase();
    const typing = tag === 'input' || tag === 'textarea';

    if (e.key === 'Escape') {
      if (scOpen) { closeSiteConfirm(false); return; }
      if (sess.asked > 0) { siteConfirm('本轮还没结束，确定要离开吗？', () => closeSession(false)); return; }
      closeSession(false);
      return;
    }
    if (e.key === ' ' && sess.wrongHold) {
      e.preventDefault();
      dontKnow();
      return;
    }
    if (e.key === ' ') {
      if (typing) return;
      e.preventDefault();
      const w = byId(sess.queue[sess.pos]);
      if (w) speak(w.en, $('#big-sound'));
      return;
    }
    if (typing) return;
    if (/^[1-4]$/.test(e.key)) {
      const btns = $$('.choice-btn');
      const b = btns[+e.key - 1];
      if (b && !sess.locked) { e.preventDefault(); b.click(); }
    }
    if (e.key === '0') {
      e.preventDefault();
      dontKnow();
      return;
    }
    if (e.key === 'Enter' && sess.awaitingNext) {
      e.preventDefault();
      dontKnow();
      return;
    }
    if (e.key === 'Enter' && sess.mode === 'card') {
      const card = $('.flash-card');
      if (card && !card.classList.contains('flipped')) { e.preventDefault(); card.click(); }
    }
  });

  /* ------------------------------------------------------------------ *
   * 15. 手柄模式（v23，2026-11-20 用户要求）：可选开关。
   *   十字键/左摇杆 = 按屏幕实际布局移动高亮（上下左右），A = 确认，B = 返回，X = 不会，Y = 朗读。
   *   拼写模式的字母输入仍用键盘，手柄负责导航与确认。
   * ------------------------------------------------------------------ */
  let padIdx = -1;
  let ladderSel = 0;
  let padPrev = [];
  let padAxisAt = 0;
  const padBtn = $('#pad-toggle');
  function syncPadChip() {
    if (!padBtn) return;
    const on = !!(db.settings && db.settings.pad);
    padBtn.textContent = on ? '🎮 手柄：开' : '🎮 手柄：关';
    padBtn.classList.toggle('active', on);
  }
  if (padBtn) padBtn.addEventListener('click', () => {
    db.settings.pad = !db.settings.pad;
    save();
    syncPadChip();
    toast(db.settings.pad ? '手柄模式已开：方向选，A 确认，B 返回，X 不会，Y 朗读，R3 钩子，Home 音乐，LT/RT 切歌，LB/RB 切关' : '手柄模式已关');
  });
  syncPadChip();
  window.addEventListener('gamepadconnected', (e) => {
    if (db.settings && db.settings.pad) toast('手柄已连接，开始学习后用十字键 + A 操作');
  });
  const padVisible = (el) => !!el && el.offsetParent !== null;
  function padTargets() {
    if (scOpen) return [$('#sc-cancel'), $('#sc-ok')].filter((el) => !!el && el.getClientRects().length > 0);
    const res = $('#study-result');
    if (res && !res.hidden) {
      return [$('#res-next-stage'), $('#res-stage-map'), $('#res-again'), $('#res-wrong-only'), $('#res-later'), $('#res-home')].filter(padVisible);
    }
    if (!sess.active) {
      if ($('#study-overlay').classList.contains('show')) return [];
      return Array.from(document.querySelectorAll('.view.active button, .view.active input, .view.active select, .sidebar button, .sidebar .nav-item, .playlist-card button')).filter(padVisible);
    }
    let list = [];
    if (sess.mode === 'card') {
      const card = $('.flash-card');
      if (card && !card.classList.contains('flipped')) list = [card];
      else list = $$('.flash-actions button');
    } else if (sess.mode === 'spell') {
      list = $$('.check-answer');
    } else {
      list = $$('.choice-btn');
      const cont = $('.choice-continue');
      if (cont) list.push(cont);
    }
    const dk = $('#dont-know');
    if (dk) list.push(dk);
    return list.filter(padVisible);
  }
  function padPaint() {
    const list = padTargets();
    $$('.pad-focus').forEach((x) => x.classList.remove('pad-focus'));
    if (!list.length) { padIdx = -1; return; }
    if (padIdx < 0 || padIdx >= list.length) padIdx = 0;
    const t = list[padIdx];
    t.classList.add('pad-focus');
    try { t.scrollIntoView({ block: 'nearest' }); } catch (e) {}
  }
  // 按方向移动高亮：用各按钮在屏幕上的实际位置（getBoundingClientRect）找该方向上
  // 最近的元素。这样 2 列选项网格里 上/下 自然跨行（选3↑→选1、选4↑→选2），
  // 左/右 在同一行内移动；到边缘无候选则停住。旧版是线性 ±1 步进且左右键被并进
  // 上下（14→-1、15→+1），所以选3按上会跳到选2、左右根本不横向移动。
  function padMoveDir(dir) {
    const list = padTargets();
    if (!list.length) return;
    if (padIdx < 0 || padIdx >= list.length) { padIdx = 0; padPaint(); return; }
    const cur = list[padIdx].getBoundingClientRect();
    const cx = cur.left + cur.width / 2;
    const cy = cur.top + cur.height / 2;
    const horiz = dir === 'left' || dir === 'right';
    // 先在同一行（左右移）/同一列（上下移）内找：候选与当前元素的投影区间要重叠，
    // 避免整行宽的「不会」按钮抢走左右移动；同行/同列无候选时再放宽到该方向全部元素。
    function pick(requireBand) {
      let best = -1;
      let bestScore = Infinity;
      list.forEach((elm, i) => {
        if (i === padIdx) return;
        const r = elm.getBoundingClientRect();
        if (requireBand) {
          if (horiz) { if (r.bottom < cur.top + 4 || r.top > cur.bottom - 4) return; }
          else if (r.right < cur.left + 4 || r.left > cur.right - 4) return;
        }
        const dx = (r.left + r.width / 2) - cx;
        const dy = (r.top + r.height / 2) - cy;
        let primary = 0;
        let cross = 0;
        if (dir === 'left') { if (dx >= -4) return; primary = -dx; cross = Math.abs(dy); }
        else if (dir === 'right') { if (dx <= 4) return; primary = dx; cross = Math.abs(dy); }
        else if (dir === 'up') { if (dy >= -4) return; primary = -dy; cross = Math.abs(dx); }
        else { if (dy <= 4) return; primary = dy; cross = Math.abs(dx); }
        const score = primary + cross * 2;
        if (score < bestScore) { bestScore = score; best = i; }
      });
      return best;
    }
    let best = pick(true);
    if (best < 0) best = pick(false);
    if (best >= 0) { padIdx = best; padPaint(); }
  }
  function padConfirm() {
    if (scOpen) { const list = padTargets(); if (list.length) { if (padIdx < 0 || padIdx >= list.length) padIdx = 0; list[padIdx].click(); } return; }
    const res = $('#study-result');
    if (res && !res.hidden) { const nb = $('#res-next-stage'); const b = (nb && !nb.hidden) ? nb : $('#res-again'); if (b) b.click(); return; }
    if (!sess.active) {
      const list = padTargets();
      if (!list.length) return;
      if (padIdx < 0 || padIdx >= list.length) padIdx = 0;
      list[padIdx].click();
      return;
    }
    if (sess.awaitingNext) { dontKnow(); return; }
    const list = padTargets();
    if (!list.length) return;
    if (padIdx < 0 || padIdx >= list.length) padIdx = 0;
    list[padIdx].click();
    padIdx = -1;
  }
  function cycleMode(step) {
    const chips = $$('.mode-chip').filter(padVisible);
    if (!chips.length) return;
    let cur = chips.findIndex((c) => c.dataset.mode === sess.mode);
    if (cur < 0) cur = 0;
    const next = chips[(cur + step + chips.length) % chips.length];
    if (next) { next.click(); padIdx = -1; padPaint(); }
  }
  function padBack() {
    if (scOpen) { closeSiteConfirm(false); return; }
    if (!sess.active) return;
    if (sess.asked > 0) { siteConfirm('本轮还没结束，确定要离开吗？', () => closeSession(false)); return; }
    closeSession(false);
  }
  function padHook() {
    const w = byId(sess.queue[sess.pos]);
    if (!w) return;
    if (sess.mode === 'card') {
      const card = $('.flash-card');
      if (card && !card.classList.contains('flipped')) { card.click(); return; }
      toast(w.hook ? '钩子：' + w.hook : '这个词还没有钩子');
      return;
    }
    const hb = $('.quiz-hook-btn');
    if (hb && hb.offsetParent !== null) { hb.click(); return; }
    toast(w.hook ? '钩子：' + w.hook : '这个词还没有钩子');
  }
  // v30：选关图渲染后，把手柄的关卡选择默认落到第一个未完成关
  function padFocusStage(k) {
    if (!k) return;
    const btns = $$('.ladder-btn, .ladder-node').filter((b) => !b.disabled);
    const idx = btns.findIndex((b) => b.dataset && b.dataset.stage === String(k));
    if (idx >= 0) ladderSel = idx;
  }
  function padStageNav(step) {
    if (scOpen) return;
    if (sess.active && sess.stage) {
      const t = sess.stage + step;
      if (t < 1 || t > 7) return;
      if (!ladderQueue(t).length) return toast(step > 0 ? '下一关本批已经全部过关了' : '上一关本批已经全部过关了');
      closeSession(true);
      startStage(t);
      return;
    }
    if (!sess.active) {
      const btns = $$('.ladder-btn, .ladder-node').filter((b) => !b.disabled);
      if (!btns.length) return;
      ladderSel = ((ladderSel + step) % btns.length + btns.length) % btns.length;
      const all = padTargets();
      const bi = all.indexOf(btns[ladderSel]);
      if (bi >= 0) { padIdx = bi; padPaint(); }
    }
  }
  function padLoop() {
    requestAnimationFrame(padLoop);
    if (!(db.settings && db.settings.pad)) return;
    const gps = navigator.getGamepads ? navigator.getGamepads() : [];
    let gp = null;
    for (const g of gps) { if (g && g.connected) { gp = g; break; } }
    if (!gp) { padPrev = []; return; }
    const pressed = (i) => !!(gp.buttons[i] && gp.buttons[i].pressed);
    const edge = (i) => pressed(i) && !padPrev[i];
    const now = Date.now();
    // 左摇杆：axes[1] 纵向、axes[0] 横向（旧版只读纵向，且十字键 14/15 被并进上下）
    const ax = gp.axes && gp.axes.length > 0 ? gp.axes[0] : 0;
    const ay = gp.axes && gp.axes.length > 1 ? gp.axes[1] : 0;
    let stickDir = '';
    if (ay < -0.6) stickDir = 'up';
    else if (ay > 0.6) stickDir = 'down';
    else if (ax < -0.6) stickDir = 'left';
    else if (ax > 0.6) stickDir = 'right';
    if (stickDir && now - padAxisAt > 220) { padMoveDir(stickDir); padAxisAt = now; }
    // 十字键（标准映射）：12 上、13 下、14 左、15 右
    if (edge(12)) padMoveDir('up');
    if (edge(13)) padMoveDir('down');
    if (edge(14)) padMoveDir('left');
    if (edge(15)) padMoveDir('right');
    if (edge(0)) padConfirm();
    if (edge(1)) padBack();
    if (edge(2) && !scOpen && sess.active && !sess.locked) dontKnow();
    if (edge(3) && sess.active) { const w = byId(sess.queue[sess.pos]); if (w) speak(w.en, $('#big-sound')); }
    if (edge(16)) { if (window.WordsBGM) window.WordsBGM.toggle(); }
    if (edge(6)) { if (window.WordsBGM) window.WordsBGM.prev(); }
    if (edge(7)) { if (window.WordsBGM) window.WordsBGM.next(); }
    if (edge(4)) padStageNav(-1);
    if (edge(5)) padStageNav(1);
    if (edge(11) && !scOpen && sess.active) padHook();
    if (!sess.active && padIdx < 0) { const l = padTargets(); if (l.length) { padIdx = 0; padPaint(); } }
    padPrev = gp.buttons.map((b) => !!b.pressed);
  }
  requestAnimationFrame(padLoop);

  /* ------------------------------------------------------------------ *
   * 14. 导入
   * ------------------------------------------------------------------ */
  const importModal = $('#import-modal');
  const wordInput = $('#word-input');

  function openImport() {
    importModal && importModal.classList.add('show');
    importModal && importModal.setAttribute('aria-hidden', 'false');
    setTimeout(() => { if (wordInput) wordInput.focus(); }, 120);
    updatePreview();
  }
  function closeImport() {
    importModal && importModal.classList.remove('show');
    importModal && importModal.setAttribute('aria-hidden', 'true');
  }

  $('#open-import') && $('#open-import').addEventListener('click', openImport);
  $('#add-library') && $('#add-library').addEventListener('click', openImport);
  $('#add-library') && $('#add-library').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openImport(); }
  });
  $$('[data-close-modal]').forEach((b) => b.addEventListener('click', closeImport));
  importModal && importModal.addEventListener('click', (e) => { if (e.target === importModal) closeImport(); });

  /** 猜分隔符：在引号外的候选符号里选出现最多的 */
  function detectDelim(line) {
    const cands = ['\t', '|', ',', ';', '，'];
    let best = ',', bestN = 0;
    for (const c of cands) {
      let n = 0, q = false;
      for (const ch of line) {
        if (ch === '"') q = !q;
        else if (!q && ch === c) n++;
      }
      if (n > bestN) { bestN = n; best = c; }
    }
    return bestN ? best : null;
  }

  function splitLine(line, delim) {
    if (!delim) return [line];
    const out = [];
    let cur = '', q = false;
    for (const ch of line) {
      if (ch === '"') { q = !q; continue; }
      if (!q && ch === delim) { out.push(cur); cur = ''; }
      else cur += ch;
    }
    out.push(cur);
    return out.map((s) => s.trim());
  }

  const HEADER = /^(单词|word|english|词汇|term|原文|英文)$/i;

  function parseWords(raw) {
    const out = [];
    const bad = [];
    String(raw || '')
      .replace(/^﻿/, '')
      .split(/\r?\n/)
      .forEach((line, idx) => {
        const s = line.trim();
        if (!s || /^[#/]/.test(s)) return;

        let parts;
        const delim = detectDelim(s);
        if (delim) parts = splitLine(s, delim);
        else parts = s.split(/\s{2,}|\s+[-–—]\s+/).map((x) => x.trim());

        const en = (parts[0] || '').replace(/^["']|["']$/g, '').trim();
        if (!en) return;
        if (idx === 0 && HEADER.test(en)) return;           // 跳过表头

        if (!/[a-zA-Z]/.test(en)) { bad.push(s); return; }  // 第一列必须含英文

        let zh = '';
        let phonetic = '';
        for (let i = 1; i < parts.length; i++) {
          const p = (parts[i] || '').trim();
          if (!p) continue;
          if (!phonetic && /^\/.*\/$|^\[.*\]$/.test(p)) phonetic = p;
          else zh = zh ? zh + '，' + p : p;
        }
        out.push({ en, zh: zh || '待补充释义', phonetic });
      });
    return { list: out, bad };
  }

  function dedupeKey(s) { return String(s).trim().toLowerCase(); }

  function analyze(raw) {
    const { list, bad } = parseWords(raw);
    const existing = new Set(db.words.map((w) => dedupeKey(w.en)));
    const seen = new Set();
    let fresh = 0, dup = 0;
    const rows = list.map((w) => {
      const k = dedupeKey(w.en);
      const isDup = existing.has(k) || seen.has(k);
      if (isDup) dup++; else fresh++;
      seen.add(k);
      return { w, dup: isDup };
    });
    return { rows, fresh, dup, bad: bad.length };
  }

  function updatePreview() {
    const box = $('#import-preview');
    const cnt = $('#preview-count');
    const listBox = $('#preview-list');
    if (!box || !cnt || !listBox) return;
    const raw = wordInput ? wordInput.value : '';
    if (!raw.trim()) { box.hidden = true; return; }

    const { rows, fresh, dup, bad } = analyze(raw);
    box.hidden = false;
    cnt.textContent = '';
    cnt.appendChild(el('em', null, '可导入 ' + fresh + ' 个'));
    cnt.appendChild(document.createTextNode(dup ? ' · 重复 ' + dup + ' 个' : ''));
    if (bad) cnt.appendChild(el('i', null, ' · 无法识别 ' + bad + ' 行'));

    listBox.textContent = '';
    rows.slice(0, 10).forEach(({ w, dup: d }) => {
      const row = el('div', d ? 'dup' : null);
      row.appendChild(el('b', null, w.en));
      row.appendChild(el('span', null, w.zh));
      listBox.appendChild(row);
    });
    if (rows.length > 10) {
      listBox.appendChild(el('div', null, `…以及另外 ${rows.length - 10} 行`));
    }
  }

  wordInput && wordInput.addEventListener('input', updatePreview);

  // 拖拽 + 选择文件
  const dropZone = $('#drop-zone');
  const fileInput = $('#file-input');
  function readFile(f) {
    if (!f) return;
    if (f.size > 4 * 1024 * 1024) return toast('文件太大（超过 4MB）');
    const r = new FileReader();
    r.onload = () => {
      if (wordInput) wordInput.value = String(r.result || '');
      updatePreview();
      toast('已读取 ' + f.name);
    };
    r.onerror = () => toast('文件读取失败');
    r.readAsText(f, 'utf-8');
  }
  fileInput && fileInput.addEventListener('change', (e) => readFile(e.target.files && e.target.files[0]));
  if (dropZone) {
    ['dragenter', 'dragover'].forEach((ev) => dropZone.addEventListener(ev, (e) => {
      e.preventDefault(); dropZone.classList.add('drag');
    }));
    ['dragleave', 'drop'].forEach((ev) => dropZone.addEventListener(ev, (e) => {
      e.preventDefault(); dropZone.classList.remove('drag');
    }));
    dropZone.addEventListener('drop', (e) => readFile(e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]));
  }

  $('#import-submit') && $('#import-submit').addEventListener('click', () => {
    const raw = wordInput ? wordInput.value : '';
    if (!raw.trim()) return toast('先粘贴或选择一些单词');
    const { rows } = analyze(raw);
    if (!rows.length) return toast('没解析到单词，检查一下格式：单词, 释义');

    let added = 0;
    rows.forEach(({ w, dup }) => {
      if (dup) return;
      db.words.push(mkWord(w.en, w.zh, w.phonetic));
      added++;
    });
    save();
    closeImport();
    if (wordInput) wordInput.value = '';
    updatePreview();
    renderLibrary();
    renderOverview();
    $('#nav-count').textContent = db.words.length;

    if (!added) {
      toast('这些词都已经在词库里了');
      return;
    }
    toast(`新增 ${added} 个单词` + (rows.length - added ? `，跳过重复 ${rows.length - added} 个` : ''));
    switchView('library');
  });

  /* ------------------------------------------------------------------ *
   * 15. 导出
   * ------------------------------------------------------------------ */
  function download(text, filename, mime) {
    try {
      const blob = new Blob([text], { type: mime || 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 4000);
    } catch (e) {
      toast('导出失败：浏览器阻止了下载');
    }
  }

  const csvCell = (v) => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';

  function exportCsv() {
    if (!db.words.length) return toast('词库是空的');
    const head = ['单词', '释义', '音标', '阶段', '答对', '答错', '下次复习'];
    const lines = [head.map(csvCell).join(',')];
    db.words.forEach((w) => {
      const m = srsOf(w);
      lines.push([
        w.en, w.zh, w.phonetic, m.stage + 1, m.right, m.wrong,
        m.due ? new Date(m.due).toLocaleDateString('zh-CN') : ''
      ].map(csvCell).join(','));
    });
    // BOM 让 Excel 正确识别 UTF-8 中文
    download('﻿' + lines.join('\r\n'), 'wordspace-' + todayKey() + '.csv', 'text/csv;charset=utf-8');
    toast('已导出 CSV（' + db.words.length + ' 个词）');
  }

  function exportJson() {
    download(JSON.stringify(db, null, 2), 'wordspace-backup-' + todayKey() + '.json', 'application/json');
    toast('已导出存档备份');
  }

  function exportAnki() {
    if (!db.words.length) return toast('词库是空的');
    const lines = db.words.map((w) => [w.en, w.zh, w.phonetic].map((v) => String(v || '').replace(/\t/g, ' ')).join('\t'));
    download(lines.join('\n'), 'wordspace-anki-' + todayKey() + '.txt', 'text/tab-separated-values;charset=utf-8');
    toast('已导出 TXT（可导入 Anki / 欧路）');
  }

  const exportMenu = $('#export-menu');
  $('#open-export') && $('#open-export').addEventListener('click', (e) => {
    e.stopPropagation();
    if (!exportMenu) return;
    exportMenu.hidden = !exportMenu.hidden;
    $('#open-export').setAttribute('aria-expanded', String(!exportMenu.hidden));
  });
  document.addEventListener('click', (e) => {
    if (!exportMenu || exportMenu.hidden) return;
    if (!exportMenu.contains(e.target) && e.target.id !== 'open-export') {
      exportMenu.hidden = true;
      const b = $('#open-export');
      b && b.setAttribute('aria-expanded', 'false');
    }
  });
  $$('[data-export]').forEach((b) => b.addEventListener('click', () => {
    const kind = b.dataset.export;
    if (kind === 'csv') exportCsv();
    else if (kind === 'json') exportJson();
    else exportAnki();
    if (exportMenu) exportMenu.hidden = true;
  }));

  /* ------------------------------------------------------------------ *
   * 16. 动效开关
   * ------------------------------------------------------------------ */
  const fxBtn = $('#fx-toggle');
  function applyFx(on) {
    document.body.classList.toggle('fx-off', !on);
    Particles.setEnabled(on);
    if (fxBtn) {
      fxBtn.style.opacity = on ? '1' : '.45';
      fxBtn.title = on ? '关闭动画' : '开启动画';
    }
  }
  if (fxBtn) {
    db.settings.fx = false; try { save(); } catch (e) {}
  applyFx(false);
    fxBtn.addEventListener('click', () => {
      const next = !(db.settings.fx !== false);
      db.settings.fx = next;
      save();
      applyFx(next);
      toast(next ? '动画已开启' : '动画已关闭（省电模式）');
    });
  }

  /* ------------------------------------------------------------------ *
   * 17. 启动
   * ------------------------------------------------------------------ */
  function boot() {
    // 周历点
    const week = $('#week-dots');
    if (week) {
      week.textContent = '';
      const now = new Date();
      const dow = now.getDay();
      for (let i = 0; i < 7; i++) {
        const d = new Date(now.getTime() + (i - dow) * DAY);
        const i2 = el('i', null, WEEK[d.getDay()]);
        const rec = db.stats.days[dayKey(d)];
        if (i === dow) i2.className = 'today';
        else if (rec && rec.count) i2.className = 'done';
        week.appendChild(i2);
      }
    }

    // 连续天数 / 等级
    const streak = db.meta.streak || 0;
    $('#streak-days').textContent = streak;
    $('#streak-days').appendChild(el('em', null, ' 天'));

    const lv = Math.min(9, Math.floor((db.stats.total || 0) / 100) + 1);
    const titles = ['起步', '入门', '熟悉', '进阶', '熟练', '稳健', '老练', '精通', '大师'];
    $('#level-label').textContent = 'Lv.' + lv + ' ' + titles[lv - 1];

    $('#nav-count').textContent = db.words.length;

    // 设置回填
    sess.mode = db.settings.mode || 'spell';
    sess.dir = db.settings.dir || 'en2zh';

    renderOverview();
    renderLibrary();
    renderLadder();
    checkAdminLogin();
    loadWordNotesV71(); // v71：拉一次标记/留言缓存，供卡片徽章与工具条
    rescueLegacySync();
    flushOutbox();
    flushSync();
    pullProgress().then(() => { try { applyDemoResetV2(); } catch (e) {} });
  }

  // 浏览器语音列表在部分环境异步加载
  if ('speechSynthesis' in window && typeof window.speechSynthesis.getVoices === 'function') {
    try { window.speechSynthesis.getVoices(); } catch (e) {}
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }

  // 便于控制台调试
  window.__wordspace = { get db() { return db; }, startSession, switchView };
})();
