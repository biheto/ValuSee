import { useState } from 'react';
import { ArrowRight, ArrowUpRight, Camera, ChevronRight, Coffee, Headphones, Laptop, List, Monitor, Refrigerator, Search, Smartphone, Sparkles } from 'lucide-react';

export const guideQuestions = [
  '相同型号，为什么价格不同？',
  '怎么计算叠券后的到手价？',
  '买显示器，先看哪些参数？',
];

const categories = [
  { name: '手机通讯', hint: '手机', icon: Smartphone },
  { name: '电脑办公', hint: '笔记本电脑', icon: Laptop },
  { name: '影音耳机', hint: '降噪耳机', icon: Headphones },
  { name: '摄影器材', hint: '微单相机', icon: Camera },
  { name: '屏幕外设', hint: '显示器', icon: Monitor },
  { name: '厨房家电', hint: '咖啡机', icon: Refrigerator },
];

const guides = [
  { title: '桌面办公', detail: '屏幕尺寸、接口与久坐舒适度', image: '/brand/market/desk.webp', question: '给日常办公升级桌面，如何挑显示器、支架和外设？', icon: Monitor },
  { title: '通勤听音', detail: '降噪、佩戴和续航怎么取舍', image: '/brand/headphones.webp', question: '帮我按降噪效果、佩戴舒适度和续航比较通勤耳机。', icon: Headphones },
  { title: '家庭咖啡角', detail: '从每天几杯选到清洁成本', image: '/brand/market/coffee.webp', question: '想在家每天做两杯咖啡，如何按预算、耗材和清洁难度挑咖啡机？', icon: Coffee },
];

type Props = {
  query: string;
  onQuery: (query: string) => void;
  onSearch: (query: string) => void;
  onAsk: (question: string) => void;
  onCompare: () => void;
  busy: boolean;
  browsing: boolean;
  onBrowse: () => void;
};

export function MarketEntrance({ query, onQuery, onSearch, onAsk, onCompare, busy, browsing, onBrowse }: Props) {
  const [askMode, setAskMode] = useState(false);
  function chooseCategory(keyword: string) {
    setAskMode(false);
    onQuery(keyword);
    onSearch(keyword);
  }

  return <>
    <header className="market-mast">
      <h1>购物发现</h1>
      <div className="market-finder">
        <div className="market-modes" aria-label="搜索方式">
          <button type="button" aria-pressed={!askMode} onClick={() => setAskMode(false)}>搜商品</button>
          <button type="button" aria-pressed={askMode} onClick={() => setAskMode(true)}><Sparkles size={13} />问导购</button>
        </div>
        <form role="search" onSubmit={event => { event.preventDefault(); if (query.trim()) askMode ? onAsk(query.trim()) : onSearch(query.trim()); }}>
          <Search size={18} />
          <input aria-label={askMode ? '购物问题' : '商品关键词'} value={query} onChange={event => onQuery(event.target.value)} placeholder={askMode ? '输入预算、用途或选购难题' : '搜索商品，例如：降噪耳机、27 英寸显示器'} />
          <button disabled={busy || !query.trim()}>{askMode ? '去提问' : busy ? '搜索中' : '搜索商品'}</button>
        </form>
      </div>
      <button className="market-compare" onClick={onCompare}>我的对比清单 <ChevronRight size={16} /></button>
    </header>
    {!browsing ? <button className="market-back" onClick={onBrowse}>← 返回购物发现</button> : <>
      <div className="market-stage">
        <nav className="market-categories" aria-label="商品分类">
          <h2><List size={18} />商品分类</h2>
          {categories.map(({ name, hint, icon: Icon }) => <button key={name} onClick={() => chooseCategory(hint)}>
            <Icon size={17} /><span>{name}</span><ChevronRight size={13} />
          </button>)}
        </nav>
        <button className="market-cover" onClick={() => onAsk('第一台相机怎么选？请结合拍摄用途、机身预算和后续镜头成本给我建议。')}>
          <img fetchPriority="high" alt="" src="/brand/market/camera.webp" />
          <span className="market-cover-copy">
            <strong>第一台相机，<br />怎么选？</strong>
            <small>机身、镜头与预算，一起考虑。</small>
            <span>问摄影导购 <ArrowUpRight size={16} /></span>
          </span>
        </button>
        <aside className="market-helper">
          <div className="market-helper-heading"><img src="/brand/market/guide.webp" alt="" /><div><h2>小值导购</h2><p>选购问题，随时问我</p></div></div>
          <div className="market-questions">{guideQuestions.slice(0, 2).map(question => <button key={question} onClick={() => onAsk(question)}>{question}<ChevronRight size={14}/></button>)}</div>
          <button className="market-chat" onClick={() => onAsk('')}>进入导购对话 <ArrowRight size={16}/></button>
        </aside>
      </div>
      <section className="market-guides">
        <h2>按使用场景挑</h2>
        <div>{guides.map(({ title, detail, image, question, icon: Icon }) => <button key={title} onClick={() => onAsk(question)}>
          <img src={image} alt="" /><span><Icon size={16} /><strong>{title}</strong><small>{detail}</small></span><ArrowUpRight size={15}/>
        </button>)}</div>
      </section>
    </>}
  </>;
}
