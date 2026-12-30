// The detached WebView, the incoming call and the settings preview use
// these same layouts. Slots take trusted UI markup only. In the WebView,
// names and messages arrive later and are set with textContent.
const noticeBrand30='<span class="ncBrand"><svg viewBox="0 0 100 100" aria-hidden="true"><path fill="#D4FF52" d="M4 90V24C4 16.268 10.268 10 18 10H48L38 29H23V43H34V61H23V79L4 90Z"/><path fill="#9D91FF" d="M57 10H66C83.673 10 95 20.9 95 37C95 49 89.5 57.6 79.6 62L97 89H75L60 63V79L42 90V43H64C70.7 43 74 40.2 74 36C74 31.5 70.5 29 64 29H47L57 10Z"/></svg>FrameRoom</span>';
function noticeCallFrame30({type,face,title,detail,decline,accept,glow=''}){
 const wave='<span class="ncWave" aria-hidden="true">'+'<i></i>'.repeat(15)+'</span>';
 return `<span class="ncAura" aria-hidden="true">${glow}</span><div class="ncTop">${noticeBrand30}<span class="ncType">${type}</span></div>
  <div class="ncPerson">
   <div class="ncPortrait">${wave}<span class="ncCircle" aria-hidden="true">${face}</span>${wave}</div>
   <div class="ncInfo"><div class="ncName">${title}</div><div class="ncDetail">${detail}</div></div>
  </div>
  <div class="ncActions">${decline}${accept}</div>`;
}
function noticeMessageFrame30({face,title,count,body,time,open,close,tools=''}){
 return `<button type="button" class="ncOpen" ${open}>
  <span class="ncTop">${noticeBrand30}<span class="ncTime">${time}</span></span>
  <span class="ncContent">
   <span class="ncCircle" aria-hidden="true">${face}</span>
   <span class="ncInfo"><span class="ncHeading"><span class="ncName">${title}</span>${count}</span>
    <span class="ncText">${body}</span></span>
  </span>
 </button>${close}${tools}`;
}
