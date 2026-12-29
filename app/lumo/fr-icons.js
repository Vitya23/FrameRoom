// Контуры FrameRoom. Имя, значение, геометрия на сетке 24.
const frIcons=Object.fromEntries(`
chat|Переписка|M20.5 11.7a8.5 8.5 0 0 1-8.6 8.5c-1.6 0-3-.4-4.3-1.1L3 20.4l1.3-4.5A8.6 8.6 0 1 1 20.5 11.7ZM8.3 11.8h.2m3.4 0h.2m3.4 0h.2
leaveView|Завершить просмотр|M16 4H4q-2 0-2 2v10q0 2 2 2h16q2 0 2-2v-5M12 18v3m-4 0h8M17 3l5 5m0-5-5 5
group|Группы|M3 5.5A2.5 2.5 0 0 1 5.5 3h2A2.5 2.5 0 0 1 10 5.5v2A2.5 2.5 0 0 1 7.5 10h-2A2.5 2.5 0 0 1 3 7.5ZM14 5.5A2.5 2.5 0 0 1 16.5 3h2A2.5 2.5 0 0 1 21 5.5v2a2.5 2.5 0 0 1-2.5 2.5h-2A2.5 2.5 0 0 1 14 7.5ZM3 16.5A2.5 2.5 0 0 1 5.5 14h2a2.5 2.5 0 0 1 2.5 2.5v2A2.5 2.5 0 0 1 7.5 21h-2A2.5 2.5 0 0 1 3 18.5ZM14 16.5a2.5 2.5 0 0 1 2.5-2.5h2a2.5 2.5 0 0 1 2.5 2.5v2a2.5 2.5 0 0 1-2.5 2.5h-2a2.5 2.5 0 0 1-2.5-2.5Z
folderPlus|Создать категорию|M3 6a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2ZM12 10v6m-3-3h6
cast|Канал трансляций|M2 6q0-2 2-2h16q2 0 2 2v10q0 2-2 2H4q-2 0-2-2Zm8 2 5 3-5 3ZM12 18v3m-4 0h8
window|Окно программы|M3 6q0-2 2-2h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2ZM3 9h18M6.5 6.5h.1m3 0h.1
globe|Открыть сайт|M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM3 12h18M12 3c-5 4-5 14 0 18 5-4 5-14 0-18Z
friends|Друзья|M3 20q0-6 6-6t6 6M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM17 4q5 3 0 7m0 4q4 0 4 5
user|Профиль|M16 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM4 21q0-6 8-6t8 6
add|Пригласить человека|M3 20q0-6 6-6t6 6M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0Zm3 4h6m-3-3v6
phone|Позвонить|M4 3h4l2 5-3 2q2 5 7 7l2-3 5 2v4q0 2-5 1C9 19 3 13 3 5q0-2 1-2Z
end|Завершить разговор|M2 13q10-9 20 0l-1 4-5-1v-3q-4-2-8 0v3l-5 1Z
history|Журнал звонков|M3 9a9 9 0 1 1 1 9M3 4v6h5m4-3v6l4 2
mic|Микрофон разговора|M9 6a3 3 0 0 1 6 0v6a3 3 0 0 1-6 0ZM5 11a7 7 0 0 0 14 0m-7 7v3m-3 0h6
mute|Микрофон выключен|M9 5q3-5 6 0v5M9 9v3q0 4 5 3M5 11q0 9 11 6m3-6-1 3m-6 4v3M3 3l18 18
head|Наушники|M3 16v-4a9 9 0 1 1 18 0v4M3 14h5v7H6q-3 0-3-3ZM21 14h-5v7h2q3 0 3-3Z
quiet|Звук и голос выключены|M3 18v-7q0-2 1-4M8 4q13-4 13 9v3M3 14h5v7H6q-3 0-3-3ZM16 16v5h3M3 3l18 18
cam|Видеокамера|M5 6h9q2 0 2 2v8q0 2-2 2H5q-2 0-2-2V8q0-2 2-2ZM16 10l5-3v10l-5-3
nocam|Камера выключена|M3 3l18 18M9 6h6v5l6-4v9M3 7v11h12v-3
share|Показать экран|M8 18H3V4h18v14h-5m-4 3V9m-4 4 4-4 4 4
stop|Остановить показ|M3 4H21V18H3ZM8 21h8M10 9h4v4h-4Z
screen|Монитор|M3 4h18v13H3zM12 17v4m-5 0h10
transfer|Передать на ПК|M3 8V4h18v14H9m3 0v3m-4 0h8M2 12h11m-4-4 4 4-4 4
watch|Смотреть показ|M2 12Q12-3 22 12 12 27 2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z
unwatch|Завершить просмотр|M3 3l18 18M8 6q8-3 14 6l-3 4M5 8l-3 4q6 9 14 6M10 10q-3 4 4 4
mobile|Телефон|M8 2h8q2 0 2 2v16q0 2-2 2H8q-2 0-2-2V4q0-2 2-2Zm3 17h2
wave|Запись сообщения|M3 10v4m4-8v12m5-15v18m5-14v10m4-7v4
sound|Звук источника|M3 9h4l5-5v16l-5-5H3ZM16 8q4 4 0 8M19 5q6 7 0 14
tune|Микшер|M3 7h4m4 0h10M7 4h4v6H7ZM3 17h10m4 0h4m-8-3h4v6h-4Z
gear|Настройки|M10 3h4l1 3 3 1 2-1 2 4-2 2v2l1 2-3 4-3-1-2 2H9l-1-3-3-1-2 1-1-5 2-2-1-3 3-3 2 1ZM15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0
search|Поиск|M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0Zm-2 5 6 6
pin|Закрепить|M12 3l9 9-3 1-3 4-1 4L3 10l4-1 4-3Zm-4 13-5 5
plus|Добавить|M5 12h14M12 5v14
x|Закрыть|M5 5l14 14M19 5 5 19
more|Другие действия|M5 12h.3m6.5 0h.3m6.5 0h.3
min|Свернуть|M4 12h16
max|Развернуть|M5 5h14v14H5z
restore|Восстановить|M4 8h12v12H4zM8 5h11v11
send|Отправить|M3 3l19 9-19 9 3-9ZM6 12h9
clip|Вложение|M10 13l6-6q3-2 3 1l-9 10Q2 22 4 13L14 3q8-4 8 5l-11 12q-4 3-8 0
smile|Эмодзи и реакции|M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM8 10v.5m8-.5v.5M8 15q4 4 8 0
reply|Ответить|M10 5l-7 6 7 6v-4q8 0 11 6-1-11-11-10Z
file|Файл|M5 3h9l5 5v13H5ZM14 3v6h5M9 13h6m-6 4h4
photo|Фотография|M3 4h18v16H3ZM4 17l5-5 4 4 3-3 5 5M15 9h.5
down|Скачать|M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4
back|Назад|M11 5l-7 7 7 7M4 12h16
next|Подробности|M9 5l7 7-7 7
fold|Развернуть список|M5 9l7 7 7-7
done|Подтверждено|M4 12l5 5L20 6
read|Прочитано|M2 12l5 5L17 6m-6 10 2 2L22 8
bell|Уведомления|M4 17l2-4V9a6 6 0 1 1 12 0v4l2 4ZM10 20q2 2 4 0
silent|Пауза уведомлений|M3 3l18 18M6 8v5l-2 4h12M10 20h4M9 4q9-3 9 7v2
shield|Защита звонка|M12 2l8 3v6q0 6-8 11-8-5-8-11V5ZM8 12l3 3 5-6
lock|PIN и приватность|M5 10h14v11H5ZM8 9V7a4 4 0 0 1 8 0v2m-4 5v3
play|Воспроизвести|M6 4l14 8-14 8Z
pause|Пауза|M8 5v14M16 5v14
full|На весь экран|M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6
compact|Компактный вид|M3 5h18v14H3ZM12 12h6v4h-6Z
exit|Выйти из программы|M10 4H4v16h6m-1-8h12m-5-5 5 5-5 5
stats|Статистика|M4 20v-4m5 4v-8m6 8V8m5 12V4
warn|Нужно внимание|M12 3l10 17H2Zm0 6v4m0 3v.4
retry|Повторить|M4 10A8 8 0 1 1 5 17M4 4v6h6
mention|Перейти к упоминанию|M16 8v6a2 2 0 0 0 4 1A9 9 0 1 0 16 20M16 12a4 4 0 1 0-8 0 4 4 0 1 0 8 0
hash|Текстовый канал|M9 3 6 21M18 3l-3 18M4 9h17M3 15h17
copy|Копировать|M8 8h12v13H8ZM4 16V3h11
edit|Изменить|M4 16 16 4l4 4L8 20H4ZM13 7l4 4
qr|Связать устройства|M3 3h7v7H3ZM14 3h7v7h-7ZM3 14h7v7H3Zm11 0h3v3h4v4h-4m-3 0v-2
sun|Оформление|M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1
help|Справка|M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM9 9a3 3 0 1 1 5 2l-2 2v1m0 3v.2
cloud|Резервная копия|M7 18a5 5 0 0 1-1-10 7 7 0 0 1 13 2q7 7-2 8m-5 3v-9m-3 3 3-3 3 3
`.trim().split('\n').map(x=>{let [k,label,d]=x.split('|');return [k,{label,d}]}))
function frIcon(k,z=20){if(!Object.hasOwn(frIcons,k))return '';return `<svg data-icon="${k}" aria-hidden="true" width="${z}" height="${z}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${k=='more'?3.4:z<=16?1.85:1.7}" stroke-linecap="round" stroke-linejoin="round"><path d="${frIcons[k].d}"/></svg>`}

// A1 — приоритет переписки. Общая сцена F2 для раздела групп.
Object.assign(frIcons,{
square:{label:'Остановить запись',d:'M6 6H18V18H6Z'},soundOff:{label:'Звук просмотра выключен',d:'M3 9h4l5-5v16l-5-5H3ZM16 9l5 6m0-6-5 6'},grid:{label:'Сетка участников',d:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z'},
focus:{label:'Показать крупно',d:'M3 4h18v12H3zM4 20h4m2 0h4m2 0h4'},
pair:{label:'Две области рядом',d:'M3 4h18v16H3zM12 4v16'},
pinned:{label:'Выбрать главного',d:'M6 3h12l-2 3v5l3 3v1H5v-1l3-3V6ZM12 15v6'}})

const frActions={
 MessageCircleMore:'chat',UsersRound:'friends',CircleUserRound:'user',UserRound:'user',UserRoundPlus:'add',Phone:'phone',PhoneOff:'end',PhoneMissed:'history',
 Mic:'mic',MicOff:'mute',Headphones:'head',HeadphoneOff:'quiet',Video:'cam',VideoOff:'nocam',ScreenShare:'share',ScreenShareOff:'stop',
 Monitor:'screen',Smartphone:'mobile',Volume2:'sound',VolumeX:'soundOff',Settings:'gear',Search:'search',Pin:'pin',Plus:'plus',X:'x',Ellipsis:'more',
 Send:'send',SendHorizontal:'send',Paperclip:'clip',Smile:'smile',Reply:'reply',File:'file',Image:'photo',ChevronDown:'fold',ArrowLeft:'back',
 ChevronLeft:'back',ChevronRight:'next',Check:'done',CheckCheck:'read',Bell:'bell',BellOff:'silent',Shield:'shield',Lock:'lock',Play:'play',Pause:'pause',
 Maximize:'full',Minimize:'compact',LogOut:'exit',TriangleAlert:'warn',RotateCw:'retry',AtSign:'mention',Hash:'hash',Copy:'copy',SquarePen:'edit',
 Pencil:'edit',QrCode:'qr',Sun:'sun',Cloud:'cloud',Download:'down',Globe:'globe',Radio:'cast',CircleStop:'square'
};
