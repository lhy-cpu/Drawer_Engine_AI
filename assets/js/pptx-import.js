(function(global){
  'use strict';
  // Shapes use 9525 EMU (0.75 pt) per canvas pixel, so text points convert with the same ratio to keep proportions.
  const EMU=9525,TAG_NAME='FLOWSKETCH',EPS=4800,PX_PER_PT=4/3;
  const NS={
    'http://schemas.openxmlformats.org/drawingml/2006/main':'a','http://purl.oclc.org/ooxml/drawingml/main':'a',
    'http://schemas.openxmlformats.org/presentationml/2006/main':'p','http://purl.oclc.org/ooxml/presentationml/main':'p',
    'http://schemas.openxmlformats.org/officeDocument/2006/relationships':'r','http://purl.oclc.org/ooxml/officeDocument/relationships':'r',
    'http://schemas.openxmlformats.org/officeDocument/2006/math':'m','http://purl.oclc.org/ooxml/officeDocument/math':'m',
    'http://schemas.microsoft.com/office/drawing/2010/main':'a14','http://schemas.openxmlformats.org/markup-compatibility/2006':'mc',
    'http://schemas.openxmlformats.org/package/2006/relationships':'','http://schemas.openxmlformats.org/package/2006/content-types':'','http://schemas.openxmlformats.org/officeDocument/2006/extended-properties':'',
    'http://www.w3.org/XML/1998/namespace':'xml'
  };

  // ---- Minimal namespace-aware XML reader (OOXML parts are well-formed; prefixes are canonicalised by URI) ----
  const ENTITIES={amp:'&',lt:'<',gt:'>',quot:'"',apos:"'"};
  const decode=s=>s.indexOf('&')<0?s:s.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi,(m,e)=>{if(e[0]!=='#')return ENTITIES[e]??m;const c=/^#x/i.test(e)?parseInt(e.slice(2),16):parseInt(e.slice(1),10);return c>0&&c<0x110000?String.fromCodePoint(c):m});
  const TOKEN=/<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<\?[\s\S]*?\?>|<!DOCTYPE[^>]*>|<\/([^\s>]+)\s*>|<([^\s\/>!?]+)((?:\s+[^\s=\/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g,ATTR=/([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  function qualify(raw,scope,attribute){
    const i=raw.indexOf(':');if(raw==='xmlns'||(i<0&&attribute))return raw;
    const prefix=i<0?'':raw.slice(0,i),local=i<0?raw:raw.slice(i+1);if(prefix==='xmlns')return raw;
    let c=scope[prefix];if(c===undefined)c=prefix;return c?c+':'+local:local;
  }
  function parseXml(source){
    const root={name:'#document',attrs:{},children:[],text:''},stack=[root],scopes=[Object.assign(Object.create(null),{xml:'xml'})];let m;
    TOKEN.lastIndex=0;
    while((m=TOKEN.exec(source))){
      const top=stack[stack.length-1];
      if(m[6]!==undefined){top.text+=decode(m[6]);continue}
      if(m[1]!==undefined){top.text+=m[1];continue}
      if(m[2]!==undefined){if(stack.length>1){stack.pop();scopes.pop()}continue}
      if(m[3]===undefined)continue;
      const scope=Object.create(scopes[scopes.length-1]),raw=[];let a;ATTR.lastIndex=0;
      while((a=ATTR.exec(m[4]))){const value=decode(a[2]??a[3]);if(a[1]==='xmlns')scope['']=NS[value]??value;else if(a[1].startsWith('xmlns:'))scope[a[1].slice(6)]=NS[value]??value;else raw.push([a[1],value])}
      const node={name:qualify(m[3],scope,false),attrs:{},children:[],text:''};
      for(const [k,v] of raw)node.attrs[qualify(k,scope,true)]=v;
      top.children.push(node);
      if(!m[5]){stack.push(node);scopes.push(scope)}
    }
    return root.children[0]||null;
  }
  const kids=(n,name)=>n?n.children.filter(c=>c.name===name):[];
  const kid=(n,name)=>n?n.children.find(c=>c.name===name)||null:null;
  const dig=(n,...names)=>names.reduce((x,name)=>kid(x,name),n);
  const num=(v,d=0)=>{const x=Number(v);return v!=null&&v!==''&&Number.isFinite(x)?x:d};
  const on=v=>v==='1'||v==='true'||v==='on';
  const textOf=n=>n?n.text+n.children.map(textOf).join(''):'';
  const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
  // Markup-compatibility: take the first Choice whose namespaces we understand, otherwise the Fallback.
  const UNDERSTOOD=new Set(['a','p','r','m','a14','p14','mc']);
  function expand(list){
    const out=[];
    for(const n of list){
      if(n.name!=='mc:AlternateContent'){out.push(n);continue}
      const choice=kids(n,'mc:Choice').find(c=>String(c.attrs.Requires||'').split(/\s+/).filter(Boolean).every(p=>UNDERSTOOD.has(p))),fallback=kid(n,'mc:Fallback');
      const chosen=expand((choice||fallback)?.children||[]);
      if(choice&&fallback)chosen.forEach(c=>{c.fallback=expand(fallback.children)});
      out.push(...chosen);
    }
    return out;
  }

  // ---- Bytes helpers ----
  function hashBytes(bytes){let h=0x811c9dc5;for(let i=0;i<bytes.length;i++){h^=bytes[i];h=Math.imul(h,0x01000193)>>>0}return bytes.length.toString(36)+'-'+h.toString(16)}
  function base64(bytes){let s='';for(let i=0;i<bytes.length;i+=0x8000)s+=String.fromCharCode.apply(null,bytes.subarray(i,i+0x8000));return global.btoa(s)}
  const MIME={png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',jpe:'image/jpeg',gif:'image/gif',webp:'image/webp',bmp:'image/bmp'};

  // ---- Package ----
  function joinPath(base,target){
    if(target.startsWith('/'))return target.slice(1);
    const parts=base.split('/');parts.pop();
    for(const seg of target.split('/')){if(seg==='..')parts.pop();else if(seg&&seg!=='.')parts.push(seg)}
    return parts.join('/');
  }
  function openPackage(bytes){
    const fflate=global.fflate;if(!fflate)throw Error('fflate unavailable');
    let files;try{files=fflate.unzipSync(bytes instanceof Uint8Array?bytes:new Uint8Array(bytes))}catch{throw Error('不是有效的 PPTX 文件')}
    const lower=new Map(Object.keys(files).map(k=>[k.toLowerCase(),k])),cache=new Map(),relCache=new Map();
    const read=path=>path==null?null:files[path]??files[lower.get(String(path).toLowerCase())]??null;
    const xml=path=>{if(!cache.has(path)){const b=read(path);let doc=null;if(b){try{doc=parseXml(fflate.strFromU8(b))}catch{doc=null}}cache.set(path,doc)}return cache.get(path)};
    const rels=path=>{
      if(!relCache.has(path)){
        const i=path.lastIndexOf('/'),map=new Map();
        for(const r of kids(xml(path.slice(0,i+1)+'_rels/'+path.slice(i+1)+'.rels'),'Relationship'))map.set(r.attrs.Id,{type:r.attrs.Type||'',target:r.attrs.TargetMode==='External'?null:joinPath(path,r.attrs.Target||'')});
        relCache.set(path,map);
      }
      return relCache.get(path);
    };
    const relOfType=(path,suffix)=>[...rels(path).values()].find(r=>r.type.endsWith(suffix)&&r.target)?.target||null;
    return{read,xml,rels,relOfType};
  }

  // ---- Colours ----
  const PRESET={black:'000000',white:'ffffff',red:'ff0000',green:'008000',blue:'0000ff',yellow:'ffff00',gray:'808080',grey:'808080',darkGray:'a9a9a9',lightGray:'d3d3d3',orange:'ffa500',purple:'800080',navy:'000080',teal:'008080',silver:'c0c0c0',maroon:'800000',olive:'808000',lime:'00ff00',aqua:'00ffff',fuchsia:'ff00ff',cyan:'00ffff',magenta:'ff00ff',brown:'a52a2a',pink:'ffc0cb',gold:'ffd700'};
  const COLOR_TAGS=new Set(['a:srgbClr','a:schemeClr','a:sysClr','a:prstClr','a:scrgbClr','a:hslClr']);
  const hexRgb=h=>{const s=String(h||'000000').replace(/^#/,'');return /^[\da-f]{6}$/i.test(s)?[0,2,4].map(i=>parseInt(s.slice(i,i+2),16)):[0,0,0]};
  function rgbHsl([r,g,b]){r/=255;g/=255;b/=255;const max=Math.max(r,g,b),min=Math.min(r,g,b),l=(max+min)/2;if(max===min)return[0,0,l];const d=max-min,s=l>.5?d/(2-max-min):d/(max+min);let h=max===r?(g-b)/d+(g<b?6:0):max===g?(b-r)/d+2:(r-g)/d+4;return[h*60,s,l]}
  function hslRgb(h,s,l){h=((h%360)+360)%360;const c=(1-Math.abs(2*l-1))*s,x=c*(1-Math.abs((h/60)%2-1)),m=l-c/2,[r,g,b]=h<60?[c,x,0]:h<120?[x,c,0]:h<180?[0,c,x]:h<240?[0,x,c]:h<300?[x,0,c]:[c,0,x];return[r,g,b].map(v=>(v+m)*255)}
  const linearToSrgb=v=>255*(v<=.0031308?12.92*v:1.055*Math.pow(v,1/2.4)-.055);
  function readColor(container,ctx,ph){
    const c=container&&(COLOR_TAGS.has(container.name)?container:container.children.find(x=>COLOR_TAGS.has(x.name)));if(!c)return null;
    let rgb,alpha=1;
    if(c.name==='a:srgbClr')rgb=hexRgb(c.attrs.val);
    else if(c.name==='a:sysClr')rgb=hexRgb(c.attrs.lastClr||({windowText:'000000',window:'ffffff'}[c.attrs.val]||'000000'));
    else if(c.name==='a:prstClr')rgb=hexRgb(PRESET[c.attrs.val]||'000000');
    else if(c.name==='a:scrgbClr')rgb=['r','g','b'].map(k=>linearToSrgb(clamp(num(c.attrs[k])/100000,0,1)));
    else if(c.name==='a:hslClr')rgb=hslRgb(num(c.attrs.hue)/60000,num(c.attrs.sat)/100000,num(c.attrs.lum)/100000);
    else{
      let v=c.attrs.val;
      if(v==='phClr'){if(!ph)return null;rgb=[...ph.rgb];alpha=ph.alpha}
      else{v=ctx.map[v]||v;const base=ctx.scheme[v]?readColor(ctx.scheme[v],ctx):null;rgb=base?base.rgb:hexRgb({dk1:'000000',lt1:'ffffff',dk2:'44546a',lt2:'e7e6e6',accent1:'4472c4',accent2:'ed7d31',accent3:'a5a5a5',accent4:'ffc000',accent5:'5b9bd5',accent6:'70ad47',hlink:'0563c1',folHlink:'954f72'}[v]||'000000')}
    }
    for(const t of c.children){
      const v=num(t.attrs.val)/100000;
      switch(t.name){
        case 'a:alpha':alpha=v;break;case 'a:alphaMod':alpha*=v;break;case 'a:alphaOff':alpha+=v;break;
        case 'a:tint':rgb=rgb.map(x=>x*v+255*(1-v));break;
        case 'a:shade':rgb=rgb.map(x=>x*v);break;
        case 'a:inv':rgb=rgb.map(x=>255-x);break;
        case 'a:gray':{const g=.3*rgb[0]+.59*rgb[1]+.11*rgb[2];rgb=[g,g,g];break}
        case 'a:lumMod':case 'a:lumOff':case 'a:satMod':case 'a:satOff':case 'a:hueMod':case 'a:hueOff':{
          let [h,s,l]=rgbHsl(rgb);
          if(t.name==='a:lumMod')l*=v;else if(t.name==='a:lumOff')l+=v;else if(t.name==='a:satMod')s*=v;else if(t.name==='a:satOff')s+=v;else if(t.name==='a:hueMod')h*=v;else h+=num(t.attrs.val)/60000;
          rgb=hslRgb(h,clamp(s,0,1),clamp(l,0,1));break;
        }
      }
    }
    return{rgb:rgb.map(x=>Math.round(clamp(x,0,255))),alpha:clamp(alpha,0,1)};
  }
  const hex2=x=>x.toString(16).padStart(2,'0');
  const hexOf=c=>'#'+c.rgb.map(hex2).join('');
  function css(c,opacity=1){if(!c||c.alpha<=0)return'transparent';const a=clamp(c.alpha/(opacity||1),0,1);return hexOf(c)+(a<.995?hex2(Math.round(a*255)):'')}
  function parseCss(value){
    const parsed=global.FlowSketchPptx?.parseColor?.(value);if(parsed)return{rgb:hexRgb(parsed.hex),alpha:parsed.alpha};
    const s=String(value??'').trim().toLowerCase();if(!s||s==='transparent'||s==='none')return null;
    const m=/^#([\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/.exec(s);if(!m)return null;
    const h=m[1].length<5?m[1].replace(/./g,c=>c+c):m[1];return{rgb:hexRgb(h.slice(0,6)),alpha:h.length===8?parseInt(h.slice(6),16)/255:1};
  }
  function sameColor(c,value,opacity=1){
    const p=parseCss(value),ca=c&&c.alpha>0?c.alpha:0,pa=p?p.alpha*opacity:0;
    if(!ca||!pa)return!ca&&!pa;
    return c.rgb.every((v,i)=>Math.abs(v-p.rgb[i])<=1)&&Math.abs(ca-pa)<.01;
  }
  function average(colors){const n=colors.length;return{rgb:[0,1,2].map(i=>Math.round(colors.reduce((s,c)=>s+c.rgb[i],0)/n)),alpha:colors.reduce((s,c)=>s+c.alpha,0)/n}}

  // ---- Fill, line, text ----
  function readFill(parent,ctx,ph){
    for(const c of parent?.children||[]){
      if(c.name==='a:noFill')return{kind:'none'};
      if(c.name==='a:solidFill'){const col=readColor(c,ctx,ph);return col&&col.alpha>0?{kind:'solid',color:col}:{kind:'none'}}
      if(c.name==='a:gradFill'){const stops=kids(kid(c,'a:gsLst'),'a:gs').map(g=>readColor(g,ctx,ph)).filter(Boolean);return stops.length?{kind:'solid',color:average(stops),approx:true}:{kind:'none'}}
      if(c.name==='a:pattFill'){const col=readColor(kid(c,'a:fgClr'),ctx,ph);return col?{kind:'solid',color:col,approx:true}:{kind:'none'}}
      if(c.name==='a:blipFill')return{kind:'image',node:c};
      if(c.name==='a:grpFill')return{kind:'none',approx:true};
    }
    return null;
  }
  function readLine(ln,ctx,ph,base){
    const out=base?{...base}:{width:0,color:null,dash:false,head:null,tail:null};
    if(!ln)return out;
    if(ln.attrs.w!=null)out.width=num(ln.attrs.w)/EMU;
    const fill=readFill(ln,ctx,ph);
    if(fill){out.color=fill.kind==='solid'?fill.color:null;if(out.color&&!out.width)out.width=1}
    const dash=kid(ln,'a:prstDash');if(dash)out.dash=(dash.attrs.val||'solid')!=='solid';if(kid(ln,'a:custDash'))out.dash=true;
    for(const [tag,key] of [['a:headEnd','head'],['a:tailEnd','tail']]){const e=kid(ln,tag);if(e)out[key]=e.attrs.type&&e.attrs.type!=='none'?{type:e.attrs.type,w:e.attrs.w||'med',len:e.attrs.len||'med'}:null}
    return out;
  }
  function readVisual(n,ctx){
    const spPr=kid(n,'p:spPr'),style=kid(n,'p:style');
    let fill=readFill(spPr,ctx),line={width:0,color:null,dash:false,head:null,tail:null},shadow=false;
    if(style){
      const fr=kid(style,'a:fillRef'),lr=kid(style,'a:lnRef'),er=kid(style,'a:effectRef');
      if(!fill&&fr){const idx=num(fr.attrs.idx),ph=readColor(fr,ctx);if(idx){const list=dig(ctx.fmt,idx>1000?'a:bgFillStyleLst':'a:fillStyleLst'),item=list?.children[idx>1000?idx-1001:idx-1];fill=(item&&readFill({children:[item]},ctx,ph))||(ph?{kind:'solid',color:ph}:null)}else fill={kind:'none'}}
      if(lr&&num(lr.attrs.idx)){const ph=readColor(lr,ctx),item=dig(ctx.fmt,'a:lnStyleLst')?.children[num(lr.attrs.idx)-1];line=item?readLine(item,ctx,ph):{...line,color:ph,width:ph?1:0}}
      if(er&&num(er.attrs.idx)){const item=dig(ctx.fmt,'a:effectStyleLst')?.children[num(er.attrs.idx)-1];shadow=!!dig(item,'a:effectLst','a:outerShdw')}
    }
    const ln=kid(spPr,'a:ln');if(ln)line=readLine(ln,ctx,null,line);
    const effects=kid(spPr,'a:effectLst');if(effects)shadow=!!kid(effects,'a:outerShdw');
    return{fill:fill||{kind:'none'},line,shadow};
  }
  const CJK=/[\u3000-\u303f\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff\uff00-\uffef]/;
  const DEFAULT_SIZE={title:44,ctrTitle:44,subTitle:24,body:24,obj:24};
  function themeFont(face,ctx){
    if(!face||face[0]!=='+')return face||null;
    const [kind,script]=face.slice(1).split('-'),group=dig(ctx.fonts,kind==='mj'?'a:majorFont':'a:minorFont');
    return kid(group,script==='ea'?'a:ea':script==='cs'?'a:cs':'a:latin')?.attrs.typeface||null;
  }
  function readText(body,ctx,shape,phType,inherited){
    if(!body)return null;
    const base=kid(inherited,'p:txBody'),baseLevel=dig(base,'a:lstStyle','a:lvl1pPr'),bodyPr={attrs:{...(kid(base,'a:bodyPr')?.attrs||{}),...(kid(body,'a:bodyPr')?.attrs||{})}},style=kid(shape,'p:style'),paragraphs=kids(body,'a:p'),math=[];
    let align=null,firstText=null,firstAny=null,plain='';
    const lines=paragraphs.map(p=>{
      const pPr=kid(p,'a:pPr');let line='';
      for(const c of expand(p.children)){
        if(c.name==='a:r'||c.name==='a:fld'){const t=textOf(kid(c,'a:t')),rPr=kid(c,'a:rPr');line+=t;plain+=t;if(rPr&&!firstAny)firstAny=rPr;if(rPr&&t.trim()&&!firstText)firstText=rPr;if(t.trim()&&align==null)align=pPr?.attrs.algn||null}
        else if(c.name==='a:br')line+='\n';
        else if(c.name==='a14:m'){math.push(c);line+=textOf(c);if(align==null)align=pPr?.attrs.algn||null}
      }
      return line;
    });
    if(align==null)align=kid(paragraphs[0],'a:pPr')?.attrs.algn||baseLevel?.attrs.algn||'l';
    const rPr=firstText||firstAny||paragraphs.map(p=>kid(p,'a:endParaRPr')).find(Boolean)||dig(kid(body,'a:lstStyle'),'a:lvl1pPr','a:defRPr')||null;
    const text=lines.join('\n').replace(/\s+$/,m=>m.replace(/[^\n]/g,'')).replace(/\n+$/,'');
    const fill=readFill(rPr,ctx),fontRef=kid(style,'a:fontRef');
    const color=fill?.kind==='solid'?fill.color:(fontRef&&readColor(fontRef,ctx))||readColor({name:'a:schemeClr',attrs:{val:'tx1'},children:[]},ctx);
    const latin=themeFont(kid(rPr,'a:latin')?.attrs.typeface,ctx),ea=themeFont(kid(rPr,'a:ea')?.attrs.typeface,ctx),minor=themeFont('+mn-lt',ctx),minorEa=themeFont('+mn-ea',ctx);
    const font=CJK.test(text)?ea||latin||minorEa||minor:latin||ea||minor;
    return{
      text,math,plain,hasRun:!!(firstText||firstAny),
      fontSize:(num(rPr?.attrs.sz,0)/100||num(kid(baseLevel,'a:defRPr')?.attrs.sz,0)/100||DEFAULT_SIZE[phType]||18)*(ctx.pxPerPt||PX_PER_PT),bold:on(rPr?.attrs.b),italic:on(rPr?.attrs.i),color,fontFamily:font||null,
      align:{l:'left',ctr:'center',r:'right',just:'left',dist:'center',thaiDist:'center',justLow:'left'}[align]||'left',
      vAlign:{t:'top',ctr:'center',b:'bottom'}[bodyPr?.attrs.anchor||'t']||'top',
      padding:num(bodyPr?.attrs.lIns,91440)/EMU
    };
  }

  // ---- OMML -> LaTeX ----
  const GREEK={'α':'alpha','β':'beta','γ':'gamma','δ':'delta','ϵ':'epsilon','ε':'varepsilon','ζ':'zeta','η':'eta','θ':'theta','ϑ':'vartheta','ι':'iota','κ':'kappa','λ':'lambda','μ':'mu','ν':'nu','ξ':'xi','π':'pi','ϖ':'varpi','ρ':'rho','ϱ':'varrho','σ':'sigma','ς':'varsigma','τ':'tau','υ':'upsilon','ϕ':'phi','φ':'varphi','χ':'chi','ψ':'psi','ω':'omega','Γ':'Gamma','Δ':'Delta','Θ':'Theta','Λ':'Lambda','Ξ':'Xi','Π':'Pi','Σ':'Sigma','Υ':'Upsilon','Φ':'Phi','Ψ':'Psi','Ω':'Omega'};
  const SYMBOLS={'∞':'infty','±':'pm','∓':'mp','×':'times','÷':'div','⋅':'cdot','·':'cdot','∘':'circ','∙':'bullet','≤':'le','≥':'ge','≦':'leqq','≧':'geqq','≠':'ne','≈':'approx','≡':'equiv','∼':'sim','≃':'simeq','≅':'cong','∝':'propto','≪':'ll','≫':'gg','≺':'prec','≻':'succ','⊥':'perp','∥':'parallel','∣':'mid','→':'to','←':'leftarrow','↔':'leftrightarrow','⇒':'Rightarrow','⇐':'Leftarrow','⇔':'Leftrightarrow','↦':'mapsto','↑':'uparrow','↓':'downarrow','⟶':'longrightarrow','⟵':'longleftarrow','⟹':'Longrightarrow','⟺':'Longleftrightarrow','∈':'in','∉':'notin','∋':'ni','⊂':'subset','⊃':'supset','⊆':'subseteq','⊇':'supseteq','⊊':'subsetneq','∪':'cup','∩':'cap','∖':'setminus','∅':'emptyset','∀':'forall','∃':'exists','∄':'nexists','¬':'neg','∧':'land','∨':'lor','∂':'partial','∇':'nabla','…':'ldots','⋯':'cdots','⋮':'vdots','⋱':'ddots','ℓ':'ell','ℏ':'hbar','ℜ':'Re','ℑ':'Im','ℵ':'aleph','′':'prime','⊕':'oplus','⊗':'otimes','⊙':'odot','⊖':'ominus','†':'dagger','‡':'ddagger','∠':'angle','△':'triangle','□':'square','⟨':'langle','⟩':'rangle','⌊':'lfloor','⌋':'rfloor','⌈':'lceil','⌉':'rceil','‖':'Vert','⋆':'star','∗':'ast','∑':'sum','∏':'prod','∫':'int','∮':'oint','√':'surd','⊤':'top','⊢':'vdash','⊨':'models','≜':'triangleq','≔':'coloneqq','∴':'therefore','∵':'because','°':'circ'};
  const FUNCS=new Set(['sin','cos','tan','cot','sec','csc','arcsin','arccos','arctan','sinh','cosh','tanh','coth','log','ln','lg','exp','lim','liminf','limsup','max','min','sup','inf','det','dim','ker','deg','gcd','arg','hom','Pr']);
  const BIG={'∑':'sum','∏':'prod','∐':'coprod','⋀':'bigwedge','⋁':'bigvee','⋂':'bigcap','⋃':'bigcup','⨁':'bigoplus','⨂':'bigotimes','⨀':'bigodot','⨄':'biguplus','⨆':'bigsqcup'},INTS={'∫':'int','∬':'iint','∭':'iiint','∮':'oint','∯':'oiint','∰':'oiiint'};
  const ACCENTS={'\u0302':'hat','^':'hat','ˆ':'hat','\u0303':'tilde','~':'tilde','˜':'tilde','\u20d7':'vec','→':'vec','\u0307':'dot','˙':'dot','\u0308':'ddot','¨':'ddot','\u030c':'check','ˇ':'check','\u0306':'breve','˘':'breve','\u0301':'acute','´':'acute','\u0300':'grave','`':'grave','\u0305':'bar','\u00af':'bar','\u20d6':'overleftarrow','\u20e1':'overleftrightarrow'};
  const DELIMS={'(':'(',')':')','[':'[',']':']','{':'\\{','}':'\\}','|':'|','‖':'\\|','⟨':'\\langle','⟩':'\\rangle','〈':'\\langle','〉':'\\rangle','⌊':'\\lfloor','⌋':'\\rfloor','⌈':'\\lceil','⌉':'\\rceil','∣':'|','∥':'\\|','/':'/','\\':'\\backslash','':'.'};
  const MATRIX_ENV={'()':'pmatrix','[]':'bmatrix','{}':'Bmatrix','||':'vmatrix','‖‖':'Vmatrix'};
  const SCRIPTS={'double-struck':'mathbb',script:'mathcal',fraktur:'mathfrak','sans-serif':'mathsf',monospace:'mathtt'};
  // PowerPoint rewrites math letters as Mathematical Alphanumeric Symbols (e.g. U+1D465 for italic x); map them back to letters plus a font command.
  const LETTERLIKE={0x210e:'',0x212c:'mathcal',0x2130:'mathcal',0x2131:'mathcal',0x210b:'mathcal',0x2110:'mathcal',0x2112:'mathcal',0x2133:'mathcal',0x211b:'mathcal',0x212f:'mathcal',0x210a:'mathcal',0x2134:'mathcal',0x212d:'mathfrak',0x210c:'mathfrak',0x2128:'mathfrak',0x2102:'mathbb',0x210d:'mathbb',0x2115:'mathbb',0x2119:'mathbb',0x211a:'mathbb',0x211d:'mathbb',0x2124:'mathbb'};
  function mathFont(cp){
    if(cp in LETTERLIKE)return LETTERLIKE[cp];
    if(cp<0x1d400||cp>0x1d7ff)return null;
    if(cp<0x1d6a4)return['mathbf','','boldsymbol','mathcal','mathcal','mathfrak','mathbb','mathfrak','mathsf','mathsf','mathsf','mathsf','mathtt'][Math.floor((cp-0x1d400)/52)];
    if(cp<0x1d6a8)return'';
    if(cp<0x1d7ce)return['boldsymbol','','boldsymbol','boldsymbol','boldsymbol'][Math.floor((cp-0x1d6a8)/58)]??'';
    return['mathbf','mathbb','mathsf','mathsf','mathtt'][Math.floor((cp-0x1d7ce)/10)]??'';
  }
  function joinTex(parts){let out='';for(const p of parts){if(!p)continue;if(/\\[A-Za-z]+$/.test(out)&&/^[A-Za-z]/.test(p))out+=' ';out+=p}return out}
  const grp=s=>!s?'{}':(Array.from(s).length===1&&!/[\\{}\s]/.test(s))||/^\\[A-Za-z]+$/.test(s)?s:'{'+s+'}';
  function charTex(ch,align){
    if(GREEK[ch])return'\\'+GREEK[ch];if(SYMBOLS[ch])return'\\'+SYMBOLS[ch];
    if(ch==='&'&&align)return'&';
    if('#$%&_{}'.includes(ch))return'\\'+ch;
    if(/[\u2061-\u2064\u200b]/.test(ch))return'';
    return{'\\':'\\backslash','~':'\\sim','^':'\\hat{}','−':'-','\u00a0':'~','\u2003':'\\quad','\u2002':'\\enspace','\u2004':'\\;','\u2005\u200a':'\\;','\u2005':'\\:','\u205f':'\\:'}[ch]??(/\s/.test(ch)?'':ch);
  }
  function spaces(n){let out='';while(n>=12){out+='\\qquad ';n-=12}while(n>=6){out+='\\quad ';n-=6}out+='\\,'.repeat(n);return out.trim()}
  function ommlToLatex(input){
    try{
      const node=typeof input==='string'?parseXml(input):input;if(!node)return null;
      const para=node.name==='m:oMathPara'?node:kid(node,'m:oMathPara'),maths=para?kids(para,'m:oMath'):node.name==='m:oMath'?[node]:kids(node,'m:oMath');
      if(!maths.length)return null;
      const display=!!para,runs=[];let budget=0,alignContext=0;
      (function collect(n){if(n.name==='m:r')runs.push(n);n.children.forEach(collect)})(para||node);
      const colorOf=r=>{const c=readFill(dig(r,'a:rPr'));return c?.kind==='solid'?hexOf(c.color):null};
      const weights=new Map();for(const r of runs){const c=colorOf(r);if(c)weights.set(c,(weights.get(c)||0)+textOf(kid(r,'m:t')).length)}
      const base=[...weights].sort((a,b)=>b[1]-a[1])[0]?.[0]||null,size=num(runs.map(r=>dig(r,'a:rPr')?.attrs.sz).find(Boolean),0)/75||null;
      // KaTeX emits one run per glyph; merging same-styled neighbours lets words such as \mathrm{softmax} survive.
      const runKey=r=>{const p=kid(r,'m:rPr');return JSON.stringify([kid(p,'m:sty')?.attrs['m:val'],kid(p,'m:scr')?.attrs['m:val'],!!kid(p,'m:nor'),colorOf(r)])};
      function seq(n){
        if(!n)return'';const parts=[];let last=null;
        for(const c of n.children){
          if(/Pr$/.test(c.name))continue;
          if(c.name==='m:r'&&last&&runKey(last)===runKey(c)){const t=kid(last,'m:t');t.text=textOf(t)+textOf(kid(c,'m:t'));t.children=[];continue}
          if(c.name==='m:r'){last={...c,children:c.children.map(x=>x.name==='m:t'?{...x,children:[],text:textOf(x)}:x)};parts.push(last)}else{last=null;parts.push(c)}
        }
        return joinTex(parts.map(conv));
      }
      const prop=(n,pr,name,d)=>kid(kid(n,pr),name)?.attrs['m:val']??d;
      function run(r){
        const text=textOf(kid(r,'m:t')),rPr=kid(r,'m:rPr'),sty=kid(rPr,'m:sty')?.attrs['m:val']||null,scr=kid(rPr,'m:scr')?.attrs['m:val']||null,normal=!!kid(rPr,'m:nor');
        let out;
        if(normal||CJK.test(text)||(sty==='p'&&/[A-Za-z]/.test(text)&&/[ \u00a0]/.test(text)))out='\\text{'+text.replace(/[\\{}#$%&_^~\u00a0]/g,c=>({'\\':'\\textbackslash{}','^':'\\textasciicircum{}','~':'\\textasciitilde{}','\u00a0':'~'}[c]||'\\'+c))+'}';
        else{
          const upright=sty==='p'&&!scr,parts=[],segments=[];
          for(const ch of text){const font=mathFont(ch.codePointAt(0)),plain=font==null?ch:ch.normalize('NFKC'),last=segments[segments.length-1];if(last&&last.font===font)last.text+=plain;else segments.push({font,text:plain})}
          for(const seg of segments){
          if(seg.font!=null){const inner=joinTex(Array.from(seg.text,c=>/[A-Za-z0-9]/.test(c)?c:charTex(c,false)));parts.push(seg.font?'\\'+seg.font+'{'+inner+'}':inner);continue}
          for(const chunk of seg.text.match(/[A-Za-z]+|\d+|\u2009+|\u2005\u200a|[\s\S]/gu)||[]){
            if(/^[A-Za-z]+$/.test(chunk))parts.push(upright?(FUNCS.has(chunk)?'\\'+chunk:chunk==='mod'?'\\bmod':'\\mathrm{'+chunk+'}'):chunk);
            else if(/^\d+$/.test(chunk))parts.push(sty==='i'||sty==='bi'?'\\mathit{'+chunk+'}':chunk);
            else if(/^\u2009+$/.test(chunk))parts.push(spaces(chunk.length));
            else parts.push(charTex(chunk,alignContext>0));
          }
          }
          out=joinTex(parts);
          if(scr&&SCRIPTS[scr])out='\\'+SCRIPTS[scr]+'{'+out+'}';
          else if(sty==='b')out='\\mathbf{'+out+'}';
          else if(sty==='bi')out='\\boldsymbol{'+out+'}';
        }
        const color=colorOf(r);
        return color&&base&&color!==base&&out?'\\textcolor{'+color+'}{'+out+'}':out;
      }
      function delimited(n){
        const beg=prop(n,'m:dPr','m:begChr','('),end=prop(n,'m:dPr','m:endChr',')'),sep=prop(n,'m:dPr','m:sepChr','|'),items=kids(n,'m:e');
        const only=items.length===1?items[0].children.filter(c=>!/Pr$/.test(c.name)):[];
        if(only.length===1&&only[0].name==='m:f'&&prop(only[0],'m:fPr','m:type','bar')==='noBar'&&beg==='('&&end===')')return'\\binom{'+seq(kid(only[0],'m:num'))+'}{'+seq(kid(only[0],'m:den'))+'}';
        if(only.length===1&&only[0].name==='m:m'){
          const m=matrix(only[0]);
          if(beg==='{'&&end==='')return'\\begin{cases}'+m.body+'\\end{cases}';
          if(m.center&&MATRIX_ENV[beg+end])return'\\begin{'+MATRIX_ENV[beg+end]+'}'+m.body+'\\end{'+MATRIX_ENV[beg+end]+'}';
        }
        if(!(beg in DELIMS)||!(end in DELIMS))throw Error('delimiter');
        return'\\left'+DELIMS[beg]+' '+items.map(seq).join(' \\middle'+(DELIMS[sep]||'|')+' ')+' \\right'+DELIMS[end];
      }
      function matrix(n){
        const rows=kids(n,'m:mr').map(r=>kids(r,'m:e')),cols=Math.max(1,...rows.map(r=>r.length)),align=[];
        for(const mc of kids(dig(n,'m:mPr','m:mcs'),'m:mc')){const count=Math.max(1,num(prop(mc,'m:mcPr','m:count','1'),1)),jc=prop(mc,'m:mcPr','m:mcJc','center');for(let i=0;i<count;i++)align.push(jc)}
        const spec=Array.from({length:cols},(_,i)=>({left:'l',right:'r'}[align[i]||align[align.length-1]]||'c')).join('');
        return{center:/^c+$/.test(spec),spec,body:rows.map(r=>r.map(seq).join(' & ')).join(' \\\\ ')};
      }
      function conv(n){
        if(++budget>20000)throw Error('budget');
        switch(n.name){
          case 'm:r':return run(n);
          case 'm:oMath':case 'm:e':case 'm:num':case 'm:den':case 'm:sub':case 'm:sup':case 'm:deg':case 'm:lim':case 'm:fName':case 'm:box':return seq(n);
          case 'm:f':{const type=prop(n,'m:fPr','m:type','bar'),num_=seq(kid(n,'m:num')),den=seq(kid(n,'m:den'));return type==='noBar'?'\\genfrac{}{}{0pt}{}{'+num_+'}{'+den+'}':type==='bar'?'\\frac{'+num_+'}{'+den+'}':grp(num_)+'/'+grp(den)}
          case 'm:rad':{const deg=seq(kid(n,'m:deg')),body=seq(kid(n,'m:e'));return on(prop(n,'m:radPr','m:degHide','0'))||!deg?'\\sqrt{'+body+'}':'\\sqrt['+deg+']{'+body+'}'}
          case 'm:sSub':return grp(seq(kid(n,'m:e')))+'_{'+seq(kid(n,'m:sub'))+'}';
          case 'm:sSup':return grp(seq(kid(n,'m:e')))+'^{'+seq(kid(n,'m:sup'))+'}';
          case 'm:sSubSup':return grp(seq(kid(n,'m:e')))+'_{'+seq(kid(n,'m:sub'))+'}^{'+seq(kid(n,'m:sup'))+'}';
          case 'm:sPre':return'{}_{'+seq(kid(n,'m:sub'))+'}^{'+seq(kid(n,'m:sup'))+'}'+grp(seq(kid(n,'m:e')));
          case 'm:nary':{
            const chr=prop(n,'m:naryPr','m:chr','∫'),isInt=!!INTS[chr],loc=prop(n,'m:naryPr','m:limLoc',isInt?'subSup':'undOvr'),sub=on(prop(n,'m:naryPr','m:subHide','0'))?'':seq(kid(n,'m:sub')),sup=on(prop(n,'m:naryPr','m:supHide','0'))?'':seq(kid(n,'m:sup'));
            let op=INTS[chr]||BIG[chr]?'\\'+(INTS[chr]||BIG[chr]):charTex(chr);
            const preferred=display&&!isInt?'undOvr':'subSup';if((sub||sup)&&loc!==preferred)op+=loc==='undOvr'?'\\limits':'\\nolimits';
            return joinTex([op+(sub?'_{'+sub+'}':'')+(sup?'^{'+sup+'}':''),seq(kid(n,'m:e'))]);
          }
          case 'm:acc':{const chr=prop(n,'m:accPr','m:chr','\u0302'),body=seq(kid(n,'m:e'));return ACCENTS[chr]?'\\'+ACCENTS[chr]+'{'+body+'}':'\\overset{'+charTex(chr)+'}{'+body+'}'}
          case 'm:bar':return(prop(n,'m:barPr','m:pos','bot')==='top'?'\\overline{':'\\underline{')+seq(kid(n,'m:e'))+'}';
          case 'm:groupChr':{const chr=prop(n,'m:groupChrPr','m:chr','⏟'),pos=prop(n,'m:groupChrPr','m:pos','bot'),body=seq(kid(n,'m:e'));return chr==='⏟'?'\\underbrace{'+body+'}':chr==='⏞'?'\\overbrace{'+body+'}':(pos==='top'?'\\overset{':'\\underset{')+charTex(chr)+'}{'+body+'}'}
          case 'm:limLow':case 'm:limUpp':{
            const body=seq(kid(n,'m:e')),lim=seq(kid(n,'m:lim')),low=n.name==='m:limLow',fn=/^\\(lim|liminf|limsup|max|min|sup|inf|det|gcd|Pr)$/.test(body);
            if(fn||(low&&body.startsWith('\\underbrace{'))||(!low&&body.startsWith('\\overbrace{')))return body+(low?'_{':'^{')+lim+'}';
            return(low?'\\underset{':'\\overset{')+lim+'}{'+body+'}';
          }
          case 'm:d':return delimited(n);
          case 'm:m':{const m=matrix(n);return m.center?'\\begin{matrix}'+m.body+'\\end{matrix}':'\\begin{array}{'+m.spec+'}'+m.body+'\\end{array}'}
          case 'm:eqArr':{alignContext++;try{return'\\begin{aligned}'+kids(n,'m:e').map(seq).join(' \\\\ ')+'\\end{aligned}'}finally{alignContext--}}
          case 'm:func':return joinTex([seq(kid(n,'m:fName')),seq(kid(n,'m:e'))]);
          case 'm:borderBox':return'\\boxed{'+seq(kid(n,'m:e'))+'}';
          case 'm:phant':return on(prop(n,'m:phantPr','m:show','1'))?seq(kid(n,'m:e')):'\\phantom{'+seq(kid(n,'m:e'))+'}';
          default:if(n.name.startsWith('m:'))throw Error('unsupported '+n.name);return'';
        }
      }
      const parts=maths.map(conv).filter(Boolean);
      const latex=(parts.length>1?'\\begin{gathered}'+parts.join(' \\\\ ')+'\\end{gathered}':parts[0]||'').trim();
      if(!latex)return null;
      if(global.katex)global.katex.renderToString(latex,{displayMode:display,throwOnError:true,strict:'ignore',trust:false,output:'mathml'});
      return{latex,displayMode:display,fontSize:size,color:base};
    }catch{return null}
  }

  // ---- Geometry ----
  function readXfrm(x){
    if(!x)return null;const off=kid(x,'a:off'),ext=kid(x,'a:ext'),chOff=kid(x,'a:chOff'),chExt=kid(x,'a:chExt');
    if(!off&&!ext)return null;
    return{x:num(off?.attrs.x),y:num(off?.attrs.y),w:num(ext?.attrs.cx),h:num(ext?.attrs.cy),rot:num(x.attrs.rot)/60000,flipH:on(x.attrs.flipH),flipV:on(x.attrs.flipV),chX:num(chOff?.attrs.x),chY:num(chOff?.attrs.y),chW:num(chExt?.attrs.cx),chH:num(chExt?.attrs.cy)};
  }
  function groupPoint(g,p){
    const sx=g.chW?g.w/g.chW:1,sy=g.chH?g.h/g.chH:1,cx=g.x+g.w/2,cy=g.y+g.h/2;let x=g.x+(p.x-g.chX)*sx,y=g.y+(p.y-g.chY)*sy;
    if(g.flipH)x=2*cx-x;if(g.flipV)y=2*cy-y;
    if(g.rot){const a=g.rot*Math.PI/180,dx=x-cx,dy=y-cy;x=cx+dx*Math.cos(a)-dy*Math.sin(a);y=cy+dx*Math.sin(a)+dy*Math.cos(a)}
    return{x,y};
  }
  const mapPoint=(chain,p)=>{for(let i=chain.length-1;i>=0;i--)p=groupPoint(chain[i],p);return p};
  const normAngle=r=>{r=((r%360)+360)%360;return r>180?r-360:r};
  function mapFrame(chain,f){
    let c={x:f.x+f.w/2,y:f.y+f.h/2},w=f.w,h=f.h,rot=f.rot,flipH=f.flipH,flipV=f.flipV;
    for(let i=chain.length-1;i>=0;i--){const g=chain[i];c=groupPoint(g,c);w*=g.chW?g.w/g.chW:1;h*=g.chH?g.h/g.chH:1;if(g.flipH!==g.flipV)rot=-rot;if(g.flipH)flipH=!flipH;if(g.flipV)flipV=!flipV;rot+=g.rot}
    return{x:c.x-w/2,y:c.y-h/2,w,h,rot:normAngle(rot),flipH,flipV};
  }
  const pxFrame=(f,k)=>({x:f.x/EMU*k,y:f.y/EMU*k,w:Math.max(1,f.w/EMU*k),h:Math.max(1,f.h/EMU*k),rot:f.rot,flipH:f.flipH,flipV:f.flipV});

  // ---- Shapes ----
  const SHAPE_MAP={rect:'rect',ellipse:'ellipse',diamond:'diamond',triangle:'triangle',rightTriangle:'rtTriangle',parallelogram:'parallelogram',trapezoid:'trapezoid',pentagon:'pentagon',hexagon:'hexagon',star5:'star5',heart:'heart',cross:'plus',foldedRect:'foldedCorner',arrowRight:'rightArrow',arrowLeft:'leftArrow',arrowUp:'upArrow',arrowDown:'downArrow',arrowBoth:'leftRightArrow',chevron:'chevron',notchedArrow:'notchedRightArrow',braceLeft:'leftBrace',braceRight:'rightBrace'};
  const PRESET_KIND=Object.fromEntries(Object.entries(SHAPE_MAP).map(([k,v])=>[v,k]));
  const APPROX_KIND={roundRect:'rect',flowChartProcess:'rect',flowChartAlternateProcess:'rect',flowChartTerminator:'rect',snip1Rect:'rect',snip2SameRect:'rect',round1Rect:'rect',round2SameRect:'rect',plaque:'rect',frame:'rect',flowChartPredefinedProcess:'rect',flowChartDocument:'rect',flowChartDecision:'diamond',flowChartConnector:'ellipse',flowChartInputOutput:'parallelogram',flowChartManualOperation:'trapezoid',flowChartPreparation:'hexagon',octagon:'hexagon',decagon:'hexagon',dodecagon:'hexagon',homePlate:'chevron',star4:'star5',star6:'star5',star7:'star5',star8:'star5',star10:'star5',star12:'star5',mathPlus:'cross',upDownArrow:'arrowBoth',wedgeRectCallout:'rect',wedgeRoundRectCallout:'rect',wedgeEllipseCallout:'ellipse',cloudCallout:'ellipse',cloud:'ellipse',can:'rect',cube:'rect',bevel:'rect',donut:'ellipse',pie:'ellipse',chord:'ellipse',leftBracket:'braceLeft',rightBracket:'braceRight',bracePair:'rect',bracketPair:'rect'};
  const EXACT_APPROX=new Set(['roundRect','flowChartProcess','flowChartDecision','flowChartConnector','flowChartInputOutput']);
  const FLIPPED={arrowRight:'arrowLeft',arrowLeft:'arrowRight',braceLeft:'braceRight',braceRight:'braceLeft'},VFLIPPED={arrowUp:'arrowDown',arrowDown:'arrowUp'};
  const ARROWS={triangle:'triangle',stealth:'stealth',arrow:'open',diamond:'diamond',oval:'circle'};
  const exportedPreset=e=>{const kind=e.shapeKind||'rect';return(kind==='rect'||kind==='roundRect')&&Number(e.radius)>0?'roundRect':SHAPE_MAP[kind]||'rect'};
  function element(id,type,f){return{id,type,x:f.x,y:f.y,w:f.w,h:f.h,rotation:f.rot||0,opacity:1,visible:true,locked:false,text:'',fontSize:18,fontWeight:400,fontFamily:'HarmonyOS Sans SC',italic:false,textColor:'#172554',fill:'transparent',stroke:'transparent',strokeWidth:0,radius:0,align:'center',vAlign:'center',textOffsetX:0,textOffsetY:0,padding:8,dash:false,shadow:false,colorMode:'solid',groupId:null}}
  function applyText(e,t,k){
    if(!t)return;
    Object.assign(e,{text:t.text,fontSize:Math.max(1,t.fontSize*k),fontWeight:t.bold?700:400,italic:t.italic,textColor:css(t.color)||'#172554',align:t.align,vAlign:t.vAlign,padding:Math.max(0,t.padding*k)});
    if(t.fontFamily)e.fontFamily=t.fontFamily;
  }
  function applyPaint(e,v,k){
    const fill=v.fill.kind==='solid'?v.fill.color:null,line=v.line.color&&v.line.width>0?v.line:null,alphas=[fill?.alpha,line?.color.alpha].filter(a=>a!=null);
    // A shared translucency is how FlowSketch exports element opacity, so it maps back to opacity.
    const opacity=alphas.length&&alphas.every(a=>Math.abs(a-alphas[0])<.01)&&alphas[0]<1?alphas[0]:1;
    Object.assign(e,{opacity,fill:fill?css(fill,opacity):'transparent',stroke:line?css(line.color,opacity):'transparent',strokeWidth:line?line.width*k:0,dash:!!(line&&line.dash),shadow:!!v.shadow});
  }
  function blipImage(ctx,blip){
    const target=ctx.rels.get(blip?.attrs['r:embed'])?.target,bytes=target&&ctx.pkg.read(target),ext=String(target||'').split('.').pop().toLowerCase();
    if(!bytes||!MIME[ext])return{error:target?ext.toUpperCase()||'未知格式':'缺少图片数据'};
    return{bytes,src:'data:'+MIME[ext]+';base64,'+base64(bytes)};
  }
  function cropOf(blipFill){
    const r=kid(blipFill,'a:srcRect');if(!r)return null;
    const l=clamp(num(r.attrs.l)/1e5,0,1),t=clamp(num(r.attrs.t)/1e5,0,1),w=clamp(1-l-Math.max(0,num(r.attrs.r)/1e5),0,1-l),h=clamp(1-t-Math.max(0,num(r.attrs.b)/1e5),0,1-t);
    return l||t||w<1||h<1?(w>0&&h>0?{x:l,y:t,w,h}:null):null;
  }
  function imageElement(id,f,ctx,blipFill,report){
    const image=blipImage(ctx,kid(blipFill,'a:blip'));
    if(image.error){report.approximated++;return{...element(id,'basicShape',f),shapeKind:'rect',fill:'#f3f4f6',stroke:'#9ca3af',strokeWidth:1,dash:true,text:'图片（'+image.error+'）无法在浏览器中显示',fontSize:14,textColor:'#4b5563'}}
    return{...element(id,'image',f),src:image.src,fit:'cover',crop:cropOf(blipFill),flipX:!!f.flipH,flipY:!!f.flipV,transparentColor:null,colorTolerance:24,text:''};
  }
  function nearestSide(target,p){
    const d={left:Math.abs(p.x-target.x),right:Math.abs(p.x-target.x-target.w),top:Math.abs(p.y-target.y),bottom:Math.abs(p.y-target.y-target.h)};
    return Object.keys(d).sort((a,b)=>d[a]-d[b])[0];
  }
  function connectorElement(id,a,b,route,v,k){
    const width=Math.max(0,v.line.width*k)||(v.line.color?1:0),size=(end,key)=>end?clamp(({sm:2,med:3,lg:5}[end[key]]||3)*Math.max(2,width)*1.6,4,100):null;
    const end=v.line.tail,start=v.line.head;
    return{id,type:'connector',x:0,y:0,fromX:a.x,fromY:a.y,toX:b.x,toY:b.y,fromId:null,fromSide:null,toId:null,toSide:null,route,routeBias:Math.abs(b.x-a.x)>=Math.abs(b.y-a.y)?'horizontal':'vertical',routePoints:[],curveControls:null,stroke:v.line.color?hexOf(v.line.color):'#0b2d5c',strokeWidth:width,dash:!!v.line.dash,arrowStartStyle:start?ARROWS[start.type]||'triangle':'none',arrowEndStyle:end?ARROWS[end.type]||'triangle':'none',arrowWidth:size(end||start,'w')||14,arrowLength:size(end||start,'len')||18,arrowStart:!!start,arrowEnd:!!end,visible:true,locked:false};
  }
  function lineEnds(x,chain,k){
    const a={x:x.flipH?x.x+x.w:x.x,y:x.flipV?x.y+x.h:x.y},b={x:x.flipH?x.x:x.x+x.w,y:x.flipV?x.y:x.y+x.h},cx=x.x+x.w/2,cy=x.y+x.h/2,r=x.rot*Math.PI/180;
    const turn=p=>r?{x:cx+(p.x-cx)*Math.cos(r)-(p.y-cy)*Math.sin(r),y:cy+(p.x-cx)*Math.sin(r)+(p.y-cy)*Math.cos(r)}:p;
    return[a,b].map(p=>{const q=mapPoint(chain,turn(p));return{x:q.x/EMU*k,y:q.y/EMU*k}});
  }
  function customPath(spPr){
    const path=dig(spPr,'a:custGeom','a:pathLst','a:path');if(!path)return null;
    const pts=[];let curve=false,closed=false;
    for(const c of path.children){if(c.name==='a:close')closed=true;else{if(c.name==='a:cubicBezTo'||c.name==='a:quadBezTo'||c.name==='a:arcTo')curve=true;for(const pt of kids(c,'a:pt'))pts.push({x:num(pt.attrs.x),y:num(pt.attrs.y)})}}
    return{pts,curve,closed,w:num(path.attrs.w),h:num(path.attrs.h)};
  }
  function placeholderShape(ctx,ph){
    const type=ph.attrs.type||'obj',idx=ph.attrs.idx,body=t=>t==='obj'||t==='body',match=(n,strict)=>{
      const p=dig(nvOf(n),'p:nvPr','p:ph');if(!p)return false;const t=p.attrs.type||'obj';
      return strict?(idx!=null&&p.attrs.idx===idx)||(idx==null&&t===type):t===type||(body(t)&&body(type))||(t==='title'&&type==='ctrTitle');
    };
    for(const [part,strict] of [[ctx.layout,true],[ctx.layout,false],[ctx.master,false]]){
      for(const n of expand(dig(part,'p:cSld','p:spTree')?.children||[]))if(n.name==='p:sp'&&match(n,strict))return n;
    }
    return null;
  }
  function readTags(ctx,list){
    const out=[];
    for(const t of kids(list,'p:tags')){
      const doc=ctx.pkg.xml(ctx.rels.get(t.attrs['r:id'])?.target);
      for(const tag of kids(doc,'p:tag'))if(String(tag.attrs.name||'').toUpperCase()===TAG_NAME){try{const value=JSON.parse(tag.attrs.val);if(value&&value.v===1)out.push(value)}catch{}}
    }
    return out;
  }

  // ---- Slide context ----
  function slideContext(pkg,path){
    const slide=pkg.xml(path),layoutPath=pkg.relOfType(path,'/slideLayout'),layout=layoutPath&&pkg.xml(layoutPath),masterPath=layoutPath&&pkg.relOfType(layoutPath,'/slideMaster'),master=masterPath&&pkg.xml(masterPath),themePath=masterPath&&pkg.relOfType(masterPath,'/theme'),theme=themePath&&pkg.xml(themePath);
    const scheme={};for(const c of dig(theme,'a:themeElements','a:clrScheme')?.children||[])scheme[c.name.replace(/^a:/,'')]=c;
    let map={bg1:'lt1',tx1:'dk1',bg2:'lt2',tx2:'dk2',...(kid(master,'p:clrMap')?.attrs||{})};
    for(const part of [layout,slide]){const o=dig(part,'p:clrMapOvr','a:overrideClrMapping');if(o)map={...map,...o.attrs}}
    return{pxPerPt:PX_PER_PT,pkg,path,slide,layout,master,scheme,map,fonts:dig(theme,'a:themeElements','a:fontScheme'),fmt:dig(theme,'a:themeElements','a:fmtScheme'),rels:pkg.rels(path)};
  }
  function background(ctx){
    for(const part of [ctx.slide,ctx.layout,ctx.master]){
      const bg=dig(part,'p:cSld','p:bg');if(!bg)continue;
      const pr=kid(bg,'p:bgPr');if(pr){const f=readFill(pr,ctx);if(f)return f;continue}
      const ref=kid(bg,'p:bgRef');if(ref){const ph=readColor(ref,ctx),idx=num(ref.attrs.idx),item=idx>1000?dig(ctx.fmt,'a:bgFillStyleLst')?.children[idx-1001]:null,f=item&&readFill({children:[item]},ctx,ph);return f||(ph?{kind:'solid',color:ph}:null)}
    }
    return null;
  }
  const nvOf=n=>n.children.find(c=>/^p:nv/.test(c.name))||null;
  function collect(spTree,report){
    const entries=[];
    (function walk(nodes,chain,groupKey){
      for(const n of expand(nodes)){
        if(n.name==='p:grpSp'){const g=readXfrm(dig(n,'p:grpSpPr','a:xfrm'))||{x:0,y:0,w:0,h:0,chX:0,chY:0,chW:0,chH:0,rot:0};walk(n.children,[...chain,g],groupKey||'g'+entries.length+'-'+(dig(n,'p:nvGrpSpPr','p:cNvPr')?.attrs.id||''))}
        else if(['p:sp','p:pic','p:cxnSp','p:graphicFrame'].includes(n.name))entries.push({node:n,chain,groupKey});
        else if(['p:contentPart'].includes(n.name))report.skipped++;
      }
    })(spTree?.children||[],[],null);
    return entries;
  }

  // ---- Generic conversion (shapes authored in PowerPoint or older FlowSketch exports) ----
  function convertGeneric(entry,ctx,k,report,fresh,links){
    const n=entry.node,nv=nvOf(n),ph=dig(nv,'p:nvPr','p:ph'),frameEmu=entry.frameEmu;
    if(n.name==='p:graphicFrame')return convertFrame(entry,ctx,k,report,fresh);
    if(!frameEmu){report.skipped++;return[]}
    const f=pxFrame(frameEmu,k),spPr=kid(n,'p:spPr');
    if(n.name==='p:pic')return[imageElement(fresh(),f,ctx,kid(n,'p:blipFill'),report)];
    const v=readVisual(n,ctx),geom=kid(spPr,'a:prstGeom'),prst=geom?.attrs.prst||null;
    if(n.name==='p:cxnSp'||prst==='line'||prst==='straightConnector1'||/^(bent|curved)Connector/.test(prst||'')){
      const x=readXfrm(dig(spPr,'a:xfrm'));const [a,b]=lineEnds(x,entry.chain,k),c=connectorElement(fresh(),a,b,/^bent/.test(prst||'')?'orthogonal':/^curved/.test(prst||'')?'curve':'straight',v,k);
      const cn=kid(nv,'p:cNvCxnSpPr');links.push({element:c,from:kid(cn,'a:stCxn')?.attrs.id,to:kid(cn,'a:endCxn')?.attrs.id});
      return[c];
    }
    const path=!geom&&customPath(spPr);
    if(path&&!path.closed&&v.fill.kind==='none'&&v.line.color&&path.pts.length>=2){
      const sx=path.w?frameEmu.w/path.w:1,sy=path.h?frameEmu.h/path.h:1,pts=path.pts.map(p=>{const q=mapPoint(entry.chain,{x:frameEmu.x+p.x*sx,y:frameEmu.y+p.y*sy});return{x:q.x/EMU*k,y:q.y/EMU*k}});
      const axis=pts.every((p,i)=>!i||Math.abs(p.x-pts[i-1].x)<.5||Math.abs(p.y-pts[i-1].y)<.5),route=path.curve?'curve':pts.length===2?'straight':axis?'orthogonal':'straight';
      if(pts.length>2&&!axis&&!path.curve||path.curve)report.approximated++;
      return[connectorElement(fresh(),pts[0],pts[pts.length-1],route,v,k)];
    }
    const t=readText(kid(n,'p:txBody'),ctx,n,ph?.attrs.type||(ph?'obj':null),entry.inherited);
    if(t&&t.math.length===1&&!t.plain.trim()){
      const m=ommlToLatex(t.math[0]);
      if(m)return[{...element(fresh(),'formula',f),latex:m.latex,displayMode:m.displayMode,fontSize:Math.max(1,(m.fontSize||32)*k),textColor:m.color||css(t.color)||'#172554',formulaTemplateId:null,formulaValues:null}];
      const pic=(n.fallback||[]).find(c=>c.name==='p:pic'||kid(kid(c,'p:spPr'),'a:blipFill'));
      if(pic){report.approximated++;return[imageElement(fresh(),f,ctx,kid(pic,'p:blipFill')||kid(kid(pic,'p:spPr'),'a:blipFill'),report)]}
    }
    if(t&&t.math.length)report.approximated++;
    const out=[];
    if(v.fill.kind==='image'){out.push(imageElement(fresh(),f,ctx,v.fill.node,report));if(!t||!t.text.trim())return out}
    if(path||(prst&&!PRESET_KIND[prst]&&!EXACT_APPROX.has(prst))||v.fill.approx)report.approximated++;
    const hasText=!!(t&&t.text.trim()),plainBox=v.fill.kind!=='solid'&&!(v.line.color&&v.line.width>0);
    const e=element(fresh(),hasText&&plainBox&&(on(kid(nv,'p:cNvSpPr')?.attrs.txBox)||!prst||prst==='rect'||out.length)?'text':'basicShape',f);
    applyText(e,t,k);if(!out.length)applyPaint(e,v,k);
    if(e.type==='basicShape'){
      let kind=PRESET_KIND[prst]||APPROX_KIND[prst]||'rect';
      if(f.flipH&&FLIPPED[kind])kind=FLIPPED[kind];if(f.flipV&&VFLIPPED[kind])kind=VFLIPPED[kind];
      e.shapeKind=kind;
      const adj=num(kid(kid(geom,'a:avLst'),'a:gd')?.attrs.fmla?.replace(/^val\s+/,''),NaN),min=Math.min(f.w,f.h);
      if(prst==='roundRect'||prst==='flowChartAlternateProcess'||prst==='round2SameRect'||prst==='round1Rect')e.radius=(Number.isFinite(adj)?adj:16667)/100000*min;
      else if(prst==='flowChartTerminator')e.radius=min/2;
    }else Object.assign(e,{fill:'transparent',stroke:'transparent',strokeWidth:0,shadow:!!v.shadow});
    if(!hasText&&t)e.text='';
    out.push(e);return out;
  }
  function convertFrame(entry,ctx,k,report,fresh){
    const n=entry.node,x=readXfrm(kid(n,'p:xfrm')),data=dig(n,'a:graphic','a:graphicData');
    if(!x){report.skipped++;return[]}
    const tbl=kid(data,'a:tbl');
    if(tbl){
      const cols=kids(kid(tbl,'a:tblGrid'),'a:gridCol').map(c=>num(c.attrs.w)),rows=kids(tbl,'a:tr'),heights=rows.map(r=>num(r.attrs.h)),out=[];
      let styled=false;
      rows.forEach((row,r)=>{let c=0;for(const tc of kids(row,'a:tc')){
        const span=Math.max(1,num(tc.attrs.gridSpan,1)),rowSpan=Math.max(1,num(tc.attrs.rowSpan,1));
        if(!on(tc.attrs.hMerge)&&!on(tc.attrs.vMerge)){
          const cx=x.x+cols.slice(0,c).reduce((s,w)=>s+w,0),cy=x.y+heights.slice(0,r).reduce((s,h)=>s+h,0),w=cols.slice(c,c+span).reduce((s,v)=>s+v,0),h=heights.slice(r,r+rowSpan).reduce((s,v)=>s+v,0);
          const f=pxFrame(mapFrame(entry.chain,{x:cx,y:cy,w,h,rot:0,flipH:false,flipV:false}),k),pr=kid(tc,'a:tcPr'),fill=readFill(pr,ctx),line=['a:lnT','a:lnL','a:lnB','a:lnR'].map(t=>kid(pr,t)).find(Boolean),lv=readLine(line,ctx);
          if(!fill)styled=true;
          const e={...element(fresh(),'basicShape',f),shapeKind:'rect'};
          applyText(e,readText(kid(tc,'a:txBody'),ctx,null,null),k);
          applyPaint(e,{fill:fill||{kind:'solid',color:{rgb:[255,255,255],alpha:1}},line:lv.color?lv:{width:1,color:{rgb:[191,197,210],alpha:1},dash:false},shadow:false},k);
          e.padding=num(pr?.attrs.marL,91440)/EMU*k;e.vAlign={t:'top',ctr:'center',b:'bottom'}[pr?.attrs.anchor||'t']||'top';
          out.push(e);
        }
        c+=span;
      }});
      if(styled)report.approximated++;
      return out;
    }
    const pic=(function find(list){for(const c of expand(list)){if(c.name==='p:pic')return c;const inner=find(c.children);if(inner)return inner}return null})(data?.children||[]);
    if(pic)return[imageElement(fresh(),pxFrame(mapFrame(entry.chain,x),k),ctx,kid(pic,'p:blipFill'),report)];
    report.skipped++;return[];
  }

  // ---- Restoring FlowSketch elements from their tags, keeping edits made in PowerPoint ----
  function restore(entry,meta,ctx,k,report){
    const e=JSON.parse(JSON.stringify(meta.element)),then=meta.frame,now=entry.frameEmu,n=entry.node;
    const moved=!!(then&&now&&(Math.abs(now.x-then.x)>EPS||Math.abs(now.y-then.y)>EPS||Math.abs(now.w-then.w)>EPS||Math.abs(now.h-then.h)>EPS||Math.abs(normAngle(now.rot-(then.rot||0)/60000))>.05));
    if(e.type==='connector'||e.type==='tokenGrid'){
      if(moved){
        const dx=(now.x+now.w/2-then.x-then.w/2)/EMU*k,dy=(now.y+now.h/2-then.y-then.h/2)/EMU*k;
        if(e.type==='tokenGrid'){e.x=(Number(e.x)||0)+dx;e.y=(Number(e.y)||0)+dy}
        else{
          if(!e.fromId){e.fromX=(Number(e.fromX)||0)+dx;e.fromY=(Number(e.fromY)||0)+dy}
          if(!e.toId){e.toX=(Number(e.toX)||0)+dx;e.toY=(Number(e.toY)||0)+dy}
          if(Array.isArray(e.routePoints))e.routePoints=e.routePoints.map(p=>({x:(Number(p.x)||0)+dx,y:(Number(p.y)||0)+dy}));
        }
      }
      if(e.type==='connector'){const v=readVisual(n,ctx),c=v.fill.kind==='solid'?v.fill.color:v.line.color;if(c&&!sameColor(c,e.stroke))e.stroke=hexOf(c)}
    }else{
      if(moved){const f=pxFrame(now,k);Object.assign(e,{x:f.x,y:f.y,w:f.w,h:f.h});if(Math.abs(normAngle(now.rot-(Number(e.rotation)||0)))>.05)e.rotation=now.rot}
      if(e.type==='formula'){
        const math=n.name==='p:sp'?readText(kid(n,'p:txBody'),ctx,n,null)?.math[0]:null,m=math&&ommlToLatex(math);
        if(m&&m.latex!==meta.omml){e.latex=m.latex;if(m.fontSize)e.fontSize=m.fontSize*k;if(m.color)e.textColor=m.color}
      }else if(e.type==='image'){
        const fill=kid(n,'p:blipFill'),image=fill&&blipImage(ctx,kid(fill,'a:blip'));
        if(image&&image.bytes&&meta.media&&hashBytes(image.bytes)!==meta.media){Object.assign(e,{src:image.src,crop:cropOf(fill),transparentColor:null});delete e.imageWidth;delete e.imageHeight}
        if(then&&now&&!!now.flipH!==!!then.flipH)e.flipX=!e.flipX;if(then&&now&&!!now.flipV!==!!then.flipV)e.flipY=!e.flipY;
      }else if(n.name==='p:sp')reconcileShape(e,n,ctx,k);
    }
    if(on(dig(nvOf(n),'p:cNvPr')?.attrs.hidden))e.visible=false;
    return e;
  }
  function reconcileShape(e,n,ctx,k){
    const v=readVisual(n,ctx),t=readText(kid(n,'p:txBody'),ctx,n,null),prst=dig(n,'p:spPr','a:prstGeom')?.attrs.prst,opacity=e.opacity??1;
    const text=t?t.text:'';if(text!==String(e.text??'').replace(/\n+$/,''))e.text=text;
    if(t&&t.hasRun&&text){
      if(Math.abs(t.fontSize/ctx.pxPerPt*100-Math.round((Number(e.fontSize)||18)*75))>.5)e.fontSize=t.fontSize*k;
      if(t.bold!==((Number(e.fontWeight)||400)>=600))e.fontWeight=t.bold?700:400;
      if(t.italic!==!!e.italic)e.italic=t.italic;
      if(t.color&&!sameColor(t.color,e.textColor||'#172554'))e.textColor=css(t.color);
      if(t.align!==(['left','center','right'].includes(e.align)?e.align:'center'))e.align=t.align;
      if(t.vAlign!==(['top','center','bottom'].includes(e.vAlign)?e.vAlign:'center'))e.vAlign=t.vAlign;
    }
    if(e.type==='basicShape'&&prst&&prst!==exportedPreset(e)){
      const kind=PRESET_KIND[prst]||APPROX_KIND[prst];if(kind){e.shapeKind=kind;if(prst==='roundRect'&&!(Number(e.radius)>0))e.radius=.16667*Math.min(e.w,e.h)}
    }
    if(e.type!=='text'){
      if(v.fill.kind==='solid'){if(e.colorMode==='gradient'||!sameColor(v.fill.color,e.fill,opacity)){e.colorMode='solid';e.fill=css(v.fill.color,opacity)}}
      else if(v.fill.kind==='none'&&(e.colorMode==='gradient'||parseCss(e.fill)?.alpha>0)){e.colorMode='solid';e.fill='transparent'}
    }
    const line=v.line.color&&v.line.width>0?v.line:null,had=(Number(e.strokeWidth)||0)>0&&parseCss(e.stroke)?.alpha>0;
    if(!line){if(had)e.strokeWidth=0}
    else{
      if(!had||Math.abs(line.width-Math.max(.25,Number(e.strokeWidth)||0))>.02)e.strokeWidth=line.width*k;
      if(!sameColor(line.color,e.stroke,opacity))e.stroke=css(line.color,opacity);
      if(line.dash!==!!e.dash)e.dash=line.dash;
    }
    if(v.shadow!==!!e.shadow)e.shadow=v.shadow;
  }

  // ---- Public API ----
  function entryFrame(entry,ctx){
    const n=entry.node,x=n.name==='p:graphicFrame'?readXfrm(kid(n,'p:xfrm')):readXfrm(dig(n,'p:spPr','a:xfrm'));
    const ph=dig(nvOf(n),'p:nvPr','p:ph');entry.inherited=ph?placeholderShape(ctx,ph):null;const base=x||readXfrm(dig(entry.inherited,'p:spPr','a:xfrm'));
    return base?mapFrame(entry.chain,base):null;
  }
  function inspect(bytes){
    const pkg=openPackage(bytes),presPath=pkg.relOfType('','/officeDocument')||'ppt/presentation.xml',pres=pkg.xml(presPath);
    if(!pres||pres.name!=='p:presentation')throw Error('不是有效的 PPTX 文件');
    const size=kid(pres,'p:sldSz'),rels=pkg.rels(presPath),slides=kids(kid(pres,'p:sldIdLst'),'p:sldId').map(s=>rels.get(s.attrs['r:id'])?.target).filter(path=>path&&pkg.xml(path));
    const app=pkg.xml(pkg.relOfType('','/extended-properties')||'docProps/app.xml'),deck={pkg,cx:num(size?.attrs.cx,12192000),cy:num(size?.attrs.cy,6858000),slides,legacyFlowSketch:textOf(kid(app,'Application')).trim()==='FlowSketch'};
    deck.info=slides.map((path,index)=>{
      const ctx=slideContext(pkg,path),meta=readTags(ctx,dig(ctx.slide,'p:cSld','p:custDataLst')).find(m=>m.role==='slide'),entries=collect(dig(ctx.slide,'p:cSld','p:spTree'),{skipped:0});
      let title='',heading='',count=0;
      for(const entry of entries){
        const nv=nvOf(entry.node),tag=readTags(ctx,dig(nv,'p:nvPr','p:custDataLst'))[0];if(!tag||tag.role==='element')count++;
        const type=dig(nv,'p:nvPr','p:ph')?.attrs.type,body=readText(kid(entry.node,'p:txBody'),ctx,entry.node,null),text=body&&!body.math.length?body.text.trim().split('\n')[0].slice(0,80):'';
        if(!text)continue;if(!title)title=text;if(!heading&&(type==='title'||type==='ctrTitle'))heading=text;
      }
      return{index,hidden:ctx.slide.attrs.show==='0',title:heading||title,count,flowsketch:!!meta,name:meta?.project?.name||null};
    });
    return deck;
  }
  function importSlide(deck,index,options={}){
    const pkg=deck.pkg,ctx=slideContext(pkg,deck.slides[index]),report={approximated:0,skipped:0};
    const slideMeta=readTags(ctx,dig(ctx.slide,'p:cSld','p:custDataLst')).find(m=>m.role==='slide')||null,canvasMeta=slideMeta?.project?.canvas||null;
    // FlowSketch exports made before element tags existed wrote one point per canvas pixel.
    if(!slideMeta&&deck.legacyFlowSketch)ctx.pxPerPt=1;
    let width=deck.cx/EMU,height=deck.cy/EMU,k=1;
    if(Math.max(width,height)>6000)k=6000/Math.max(width,height);else if(Math.min(width,height)<200)k=Math.min(200/Math.min(width,height),6000/Math.max(width,height));
    width*=k;height*=k;
    const entries=collect(dig(ctx.slide,'p:cSld','p:spTree'),report),reserved=new Set();
    for(const entry of entries){const nv=nvOf(entry.node);entry.meta=readTags(ctx,dig(nv,'p:nvPr','p:custDataLst'))[0]||null;entry.frameEmu=entryFrame(entry,ctx);if(entry.meta?.role==='element'&&typeof entry.meta.element?.id==='string')reserved.add(entry.meta.element.id)}
    for(const h of slideMeta?.hidden||[])if(typeof h?.element?.id==='string')reserved.add(h.element.id);
    let counter=0;const used=new Set(),fresh=()=>{let id;do id='pptx-'+(++counter).toString(36);while(reserved.has(id)||used.has(id));used.add(id);return id};
    const elements=[],byShape=new Map(),groupKeys=new Map(),links=[];
    for(const entry of entries){
      const meta=entry.meta;let made;
      if(meta?.role==='part')continue;
      if(meta?.role==='element'&&meta.element&&typeof meta.element==='object'&&!Array.isArray(meta.element)){
        const e=restore(entry,meta,ctx,k,report);if(typeof e.id!=='string'||used.has(e.id))e.id=fresh();else used.add(e.id);made=[e];
      }else made=convertGeneric(entry,ctx,k,report,fresh,links);
      const shapeId=dig(nvOf(entry.node),'p:cNvPr')?.attrs.id;if(shapeId!=null&&made[0])byShape.set(shapeId,made[0]);
      const hidden=on(dig(nvOf(entry.node),'p:cNvPr')?.attrs.hidden);
      for(const e of made){if(hidden)e.visible=false;elements.push(e);if(entry.groupKey&&e.type!=='connector')groupKeys.set(e,entry.groupKey)}
    }
    for(const link of links)for(const [key,side] of [['from','fromSide'],['to','toSide']]){
      const target=link[key]!=null?byShape.get(link[key]):null;if(!target||target.type==='connector')continue;
      const p={x:link.element[key+'X'],y:link.element[key+'Y']};link.element[key+'Id']=target.id;link.element[side]=nearestSide(target,p);
    }
    for(const h of slideMeta?.hidden||[]){
      if(!h?.element||typeof h.element!=='object'||elements.some(e=>e.id===h.element.id))continue;
      const at=h.after?elements.findIndex(e=>e.id===h.after)+1:0;elements.splice(Math.max(0,at),0,JSON.parse(JSON.stringify(h.element)));
    }
    const bg=background(ctx);
    if(bg?.kind==='image'){const f={x:0,y:0,w:width,h:height,rot:0};elements.unshift({...imageElement(fresh(),f,ctx,bg.node,report),locked:true})}
    const ids=new Set(elements.map(e=>e.id)),groups=[],grouped=new Set();
    elements.forEach(e=>{e.groupId=null});
    for(const g of Array.isArray(slideMeta?.project?.groups)?slideMeta.project.groups:[]){
      const members=(Array.isArray(g?.memberIds)?g.memberIds:[]).filter(id=>ids.has(id)&&!grouped.has(id)&&elements.find(e=>e.id===id).type!=='connector');
      if(!members.length||typeof g.id!=='string'||ids.has(g.id)||groups.some(x=>x.id===g.id))continue;
      groups.push({...g,memberIds:members});members.forEach(id=>{grouped.add(id);elements.find(e=>e.id===id).groupId=g.id});
    }
    const buckets=new Map();for(const [e,key] of groupKeys)if(!grouped.has(e.id)){if(!buckets.has(key))buckets.set(key,[]);buckets.get(key).push(e)}
    let groupNo=0;
    for(const members of buckets.values()){if(members.length<2)continue;const id=fresh();groups.push({id,name:'组合 '+(++groupNo),memberIds:members.map(e=>e.id),autoStack:false,stackX:12,stackY:12});members.forEach(e=>{e.groupId=id})}
    const canvas={width:1400,height:900,bg:'#ffffff',grid:false,gridSize:20,snap:true,theme:0,...(canvasMeta&&typeof canvasMeta==='object'?canvasMeta:{})};
    if(!canvasMeta||Math.abs(canvasMeta.width-width)>1||Math.abs(canvasMeta.height-height)>1){canvas.width=Math.round(width);canvas.height=Math.round(height)}
    if(bg?.kind==='solid'&&(!canvasMeta||!sameColor(bg.color,canvasMeta.bg)))canvas.bg=css(bg.color);
    const page=deck.slides.length>1?` - 第 ${index+1} 页`:'',name=slideMeta?.project?.name||((options.name||'导入的演示文稿')+page);
    return{name,report,project:{version:12,name,canvas,elements,groups}};
  }
  const importSlides=(deck,indices,options)=>indices.map(index=>importSlide(deck,index,options));
  const api={parseXml,ommlToLatex,hashBytes,inspect,importSlide,importSlides,TAG_NAME};
  if(typeof module==='object'&&module.exports)module.exports=api;
  global.FlowSketchPptxImport=api;
})(typeof window==='undefined'?globalThis:window);
