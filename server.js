// エアホッケー中継サーバー (Node.js + ws) ＋ ゲーム画面の配信
// 役割: 同じルームコードの2人を繋ぎ、座標メッセージを相手へ転送するだけ。
// 同じフォルダに onraineahotuke.html を置くと、ブラウザで開いた人にゲーム画面も返す。
// 生存確認: 30秒ごとに ping を送り、応答(pong)が無い接続は切断扱いにして部屋から外す。
// 起動: node server-full7.js
var http = require('http');
var fs = require('fs');
var path = require('path');
var WebSocket = require('ws');

var PAGE_FILE = path.join(__dirname, 'onraineahotuke.html');
var PING_MS = Number(process.env.PING_MS || 30000);

function ts(){
var d = new Date();
function p(n){ return (n < 10? '0': '') + n;}
return p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
}

var server = http.createServer(function(req, res){
if(req.url === '/' || req.url === '/index.html'){
fs.readFile(PAGE_FILE, function(err, data){
if(err){
res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8'});
res.end('air-hockey relay server is running');
return;
}
res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8'});
res.end(data);
});
return;
}
res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8'});
res.end('air-hockey relay server is running');
});
var wss = new WebSocket.Server({ server: server});
var rooms = {}; // roomCode -> [ws, ws]

wss.on('connection', function(client){
client.room = null; client.role = null;
client.isAlive = true;
client.on('pong', function(){ client.isAlive = true; client.joinCheckPong = true;});
console.log(ts() + ' [接続] 新しい接続が来た');
client.on('message', function(data){
var msg; try { msg = JSON.parse(data);} catch(e) { return;}
if(msg.type === 'join'){
var room = String(msg.room || 'default').slice(0, 64);
if(!rooms[room]) rooms[room] = [];
// 切断済みの幽霊クライアントを掃除する
rooms[room] = rooms[room].filter(function(c){ return c.readyState === 1;});
if(rooms[room].length >= 2){
// 満員でも、既存接続が本当に生きてるか即確認する（幽霊なら追い出して入れる）
var existing = rooms[room].slice();
existing.forEach(function(c){ c.joinCheckPong = false; try { c.ping();} catch(e) {} });
setTimeout(function(){
rooms[room] = (rooms[room] || []).filter(function(c){
if(c.readyState === 1 && c.joinCheckPong === false){
console.log(ts() + ' [幽霊除去] 応答のない ' + (c.role || '?') + ' を部屋から外す');
try { c.terminate();} catch(e) {}
return false;
}
return c.readyState === 1;
});
if(rooms[room].length >= 2){
console.log(ts() + ' [満員] ルーム「' + room + '」は2人いるので参加を断った');
if(client.readyState === 1) client.send(JSON.stringify({ type: 'roomFull'}));
return;
}
joinRoom(client, room);
}, 1500);
return;
}
joinRoom(client, room);
return;
}
function joinRoom(client, room){
if(!rooms[room]) rooms[room] = [];
client.room = room;
var hasP1 = rooms[room].some(function(c){ return c.role === 'p1';});
client.role = hasP1? 'p2': 'p1'; // 空いてる役を割り当てる（ホストが抜けた後に来た人はホストになる）
rooms[room].push(client);
var peer = rooms[room].length === 2;
console.log(ts() + ' [参加] ルーム「' + room + '」に ' + client.role + ' として参加（現在 ' + rooms[room].length + ' 人）');
client.send(JSON.stringify({ type: 'role', role: client.role, peer: peer}));
rooms[room].forEach(function(other){
if(other!== client && other.readyState === 1){
console.log(ts() + ' [通知] ' + other.role + ' に peerJoined を送った');
other.send(JSON.stringify({ type: 'peerJoined'}));
}
});
return;
}
// それ以外は相手へそのまま転送（文字列で送る。Bufferのままだとバイナリ扱いでブラウザが捨てる）
if(msg.type === 'requestStart' || msg.type === 'start'){
console.log(ts() + ' [中継] ' + (client.role || '?') + ' から ' + msg.type + ' を相手へ転送');
}
if(client.room && rooms[client.room]){
rooms[client.room].forEach(function(other){
if(other!== client && other.readyState === 1) other.send(data.toString());
});
}
});
client.on('close', function(){
console.log(ts() + ' [切断] ' + (client.role || '未参加') + ' が切断した');
if(client.room && rooms[client.room]){
rooms[client.room] = rooms[client.room].filter(function(c){ return c!== client;});
rooms[client.room].forEach(function(other){
if(other.readyState === 1) other.send(JSON.stringify({ type: 'peerLeft'}));
});
if(rooms[client.room].length === 0) delete rooms[client.room];
}
});
});

// 生存確認: pong が返ってこない接続は幽霊なので terminate する（close が発火して部屋から外れる）
var heartbeatTimer = setInterval(function(){
wss.clients.forEach(function(client){
if(client.isAlive === false){
console.log(ts() + ' [生存確認] 応答のない ' + (client.role || '未参加') + ' を切断する');
client.terminate();
return;
}
client.isAlive = false;
try { client.ping();} catch(e) {}
});
}, PING_MS);
wss.on('close', function(){ clearInterval(heartbeatTimer);});

var port = process.env.PORT || 8080;
server.listen(port, function(){ console.log('listening on ' + port);});
