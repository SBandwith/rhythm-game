//set up the canvas
var canvas = document.getElementById("game");
var ctx = canvas.getContext("2d");
canvas.width = 600;
canvas.height = 400;

var SPR_SIZE = 48;
var DEBUG_BBOX = false;

var GROUND_Y = 320;         // y of the top of the ground

// ---- TIMING / PHYSICS (all in seconds and pixels, NOT frames) ----
// Everything is driven off the song clock so it can't drift away from the music
// (the old version moved things "per frame", so the timing changed with the frame rate).
var OBS_SPEED = 4;          // obstacle speed slider value; pixels per second = OBS_SPEED * 60
var JUMP_HEIGHT = 150;      // how high the jump peaks (px)
var AIR_BEATS = 1.25;       // how long the player is in the air, as a fraction of one beat (0.75 default)
var MIN_AIR_TIME = 0.40;    // clamp so fast songs still give a usable jump (s)
var MAX_AIR_TIME = 0.80;    // clamp so slow songs don't feel floaty (s)

var GAME_OVER = true;       // game over flag
var game_paused = false;    // pause flag

var SONG_BPM = 80;          // beats per minute of the current song
var SONG_NAME = "None";     // name of the current song
var SONG_OFFSET = 0;        // time (s) in the mp3 of the first beat (from songlist.json)
var SONG_HYPE_PTS = [];     // array of hype points (beats) in the current song
var musicOffset = 0;        // user calibration (s) for audio/keyboard lag; + = obstacles later
var HARDNESS = 1;


var MAX_STAR_AMT = 10;      // maximum number of stars that can show up during a song
var stars_generated = 0;    // number of stars that have been generated so far
var stars_collected = 0;    // number of stars that have been collected so far
var frenzy_stars_collected = 0;    // number of frenzy stars that have been collected so far

var LEAD_IN_BEATS = 4;      // no obstacles for the first few beats of the song

var UP_LEVEL_CT = 4;

var hits = 0;
var good_jumps = 0;         // current succesful jumps in the song
var total_jumps = 0;        // total jumps made in song
var streak = 0;             // longest jump streak
var song_score = 0;         // current score for the song playing
var custom_beat_mark = [];  // song times (s) of the player's jumps
var lastJumpError = null;   // how far the last jump was from the nearest beat (s)


//camera
var camera = {
	x : 0,
	y : 0
};


var game_state = "level select";        // [main menu, level select, main game, end screen]

function gameObj(x,y,w,h,img,img_offset=null){
    this.x = x;
    this.y = y;
    this.w = w;
    this.h = h;
    this.velX = 0;
    this.velY = 0;
    this.img = img;
    this.img_offset = img_offset;
    this.bbox = new bBox(0, 0, w, h);
    this.cooldown = false;
    this.invincible = false;
    this.jumping = false;
    this.jumpStart = 0;     // song time (s) when the current jump started
}

class Obstacle{
    // arriveTime = song time (s) when this obstacle is centred under the player
    constructor(arriveTime, beatIndex, y, w, h, img_offset=null){
        this.arriveTime = arriveTime;
        this.beatIndex = beatIndex;
        this.x = canvas.width;
        this.y = y;
        this.w = w;
        this.h = h;
        this.img_offset = img_offset || {x:0,y:0};
        this.img = document.getElementById("spikeIMG");
        // slightly forgiving hitbox (spikes are pointy, the corners shouldn't count)
        this.bbox = new bBox(w*0.25, h*0.25, w*0.75, h*0.75);
        this.alive = true;
        this.hit = false;       // did this obstacle hit the player?
        this.passed = false;    // has it gone past the player yet?
    }

    // position is calculated from the clock every frame, never accumulated
    update(t){
        this.x = playerCenterX() + (this.arriveTime - t) * obsSpeedPx() - this.w / 2;
        if(this.x + this.w <= 0) {
            this.alive = false;
        }
    }

    render(ctx, multiplier=1){
        if(this.alive && this.img != null) {
            ctx.drawImage(this.img, this.x+this.img_offset.x, this.y+this.img_offset.y, Math.floor(this.w*multiplier), Math.floor(this.h*multiplier));
        }
    }
}

class Star extends Obstacle{
    constructor(arriveTime, beatIndex, y, w, h){
        super(arriveTime, beatIndex, y, w, h);
        this.bbox = new bBox(0, 0, w, h);
        this.img = document.getElementById("starIMG");
    }
}

class FrenzyStar extends Star{
    constructor(arriveTime, beatIndex, y, w, h){
        super(arriveTime, beatIndex, y, w, h);
        this.img = document.getElementById("frenzyStarIMG");
    }
}

//added function
function randomObstacle(obs) {
    let randomNum = Math.floor(Math.random() * 3);
    if(randomNum == 0) {
        obs.img = document.getElementById("spikeIMG");
    } else if (randomNum == 1) {
        obs.img = document.getElementById("waterIMG");
        obs.w *= 1.2;
        obs.img_offset = {x:-15,y:-15};
    } else {
        obs.img = document.getElementById("vineIMG");
        obs.img_offset = {x:0,y:-8};
    } 
    return obs;
}

function bBox(x,y,w,h){
    this.x = x;
    this.y = y;
    this.w = w;
    this.h = h;
}

// old img offset = {x:-21,y:-20}
var player = new gameObj(100,GROUND_Y-SPR_SIZE,20,SPR_SIZE,document.getElementById("player1Img"),{x:-SPR_SIZE*0.75,y:-SPR_SIZE*0.7});
var ground = new gameObj(0,GROUND_Y,canvas.width,100,null);

var ALL_OBJS = [player];
var ALL_OBSTACLES = [];
var ALL_STARS = [];

var nextBeat = 0;       // index of the next beat we haven't decided on yet



// directionals
var upKey = "ArrowUp";     //[Up]
var leftKey = "ArrowLeft";   //[Left]
var rightKey = "ArrowRight";  //[Rigt]
var downKey = "ArrowDown";   //[Down]
var moveKeySet = [upKey, leftKey, rightKey, downKey];

// A and b
var a_key = "KeyA";   //[Z]
var b_key = "KeyB";   //[X]
var shift_key = "ShiftLeft";  //[Shift]
var space_key = "Space";
var reset_key = "KeyR";
var actionKeySet = [shift_key,a_key, b_key,space_key, reset_key];

var keys = [];
var jumpQueued = null;  // song time of a jump press that update() hasn't handled yet


// image references
var bgIMG = document.getElementById("bgIMG");





//////////////////    GENERIC FUNCTIONS   ///////////////


//checks if an element is in an array
function inArr(arr, e){
	if(arr.length == 0)
		return false;
	return arr.indexOf(e) !== -1
}


////////////////   TIMING FUNCTIONS   /////////////////

function beatSec(){ return 60 / SONG_BPM; }
function obsSpeedPx(){ return OBS_SPEED * 60; }
function playerCenterX(){ return player.x + player.w / 2; }

// air time follows the song tempo so the jump always "fits" the beat
function airTime(){
    return Math.min(MAX_AIR_TIME, Math.max(MIN_AIR_TIME, AIR_BEATS * beatSec()));
}

// smooth audio clock: aud.currentTime only updates every ~20-50ms in some
// browsers, which makes obstacles stutter. Run a performance.now() clock and
// snap it back to the real audio time if they ever disagree.
var clockPerf = 0, clockAudio = 0;
function audioNow(){
    if(aud.paused)
        return aud.currentTime;
    let est = clockAudio + (performance.now() - clockPerf) / 1000 * aud.playbackRate;
    if(Math.abs(est - aud.currentTime) > 0.05){
        clockAudio = aud.currentTime;
        clockPerf = performance.now();
        est = clockAudio;
    }
    return est;
}

// song time measured from the first beat: beat k happens at songTime() == k * beatSec()
function songTime(){
    return audioNow() - SONG_OFFSET - musicOffset;
}

// how many beats apart obstacles are at each level
function beatSpacing(){
    if(HARDNESS >= 3) return 2;
    if(HARDNESS == 2) return 4;
    return 8;
}

// how long an obstacle is on screen before it reaches the player
function lookAhead(){
    return (canvas.width - playerCenterX() + SPR_SIZE) / obsSpeedPx();
}

// the player should PRESS jump on beat k, and the obstacle is under them at the
// top of the jump, i.e. half the air time later
function arriveTimeForBeat(k){
    return k * beatSec() + airTime() / 2;
}

// start scheduling from the first beat whose obstacle hasn't come on screen yet
function resyncBeatSchedule(){
    let t = songTime() + lookAhead() - airTime() / 2;
    nextBeat = Math.max(LEAD_IN_BEATS, Math.ceil(t / beatSec()));
}


////////////////   GENERATOR FUNCTIONS   /////////////////

// spawn obstacles ahead of time so each one reaches the player on its beat
function scheduleObstacles(t){
    if(GAME_OVER || aud.paused)
        return;

    let has_star = false;
    while(arriveTimeForBeat(nextBeat) - lookAhead() <= t && nextBeat < (totBeats-4)){
        let k = nextBeat++;

        // if a hype point is scheduled for this beat, spawn a frenzy star
        let hypePoint = SONG_HYPE_PTS.includes(k);
        if(hypePoint){
            let o = new FrenzyStar(arriveTimeForBeat(k), k, GROUND_Y - JUMP_HEIGHT - SPR_SIZE, SPR_SIZE*0.75, SPR_SIZE*0.75);
            ALL_OBJS.push(o);
            ALL_STARS.push(o);
            has_star = true;
        }

        // check if on beat
        if(k % beatSpacing() != 0)
            continue;
        if(arriveTimeForBeat(k) - lookAhead() < t - 0.25)
            continue;   // we skipped ahead (seek / lag spike): don't spawn obstacles mid-screen
        
        // add the obstacle
        let o = new Obstacle(arriveTimeForBeat(k), k, GROUND_Y-SPR_SIZE, SPR_SIZE, SPR_SIZE);
        o = randomObstacle(o);

        // console.log(o);
        ALL_OBJS.push(o);
        ALL_OBSTACLES.push(o);

        // add the star with random chance based on song duration and how many stars are left
        if(!has_star && Math.random() < starChance()){
            generateStar();
            console.log("Star chance: " + starChance());
        }
    }
}

// # of beats left in the song / level (8,4,2)
function calcObstLeft(){
    return (totBeats-nextBeat) / beatSpacing();
}

function starChance(){
    return (MAX_STAR_AMT - stars_generated) / calcObstLeft();
}


// with random percent chance based on song duration and how many stars are left
// TODO: Add a variable in the songlist.json for how many stars to generate for the song; null value = 10
function generateStar(){
    // determine if a star should be generated based on random chance
    let chance = starChance(); // 10% chance for now, can be adjusted based on song duration and remaining stars

    if(Math.random() < chance){
        let y = GROUND_Y - JUMP_HEIGHT - SPR_SIZE/2; // place the star above the ground
        let w = SPR_SIZE*0.75;
        let h = SPR_SIZE*0.75;
        let arriveTime = songTime() + lookAhead();
        let beatIndex = nextBeat;
        let star = new Star(arriveTime, beatIndex, y, w, h);
        stars_generated++;
        ALL_OBJS.push(star);
        ALL_STARS.push(star);
    }
}

////////////////   COLLISIONS FUNCTIONS   /////////////////

function isColliding(sprA, sprB) {
    let sA = {
        x1: sprA.bbox.x + sprA.x,
        y1: sprA.bbox.y + sprA.y,
        x2: sprA.bbox.x + sprA.x + sprA.bbox.w,
        y2: sprA.bbox.y + sprA.y + sprA.bbox.h
    }

    let sB = {
        x1: sprB.bbox.x + sprB.x,
        y1: sprB.bbox.y + sprB.y,
        x2: sprB.bbox.x + sprB.x + sprB.bbox.w,
        y2: sprB.bbox.y + sprB.y + sprB.bbox.h
    }


    return sA.x1 < sB.x2 &&
           sA.x2 > sB.x1 &&
           sA.y1 < sB.y2 &&
           sA.y2 > sB.y1;
}

function onGround(spr) {
    return !spr.jumping;
}

// how early/late (s) a jump can be and still clear an obstacle
function timingWindow(){
    let T = airTime();
    let obsTop = 276;                              // top of obstacle hitbox
    let needRise = GROUND_Y - obsTop;                  // how far the player's feet must rise
    if(needRise >= JUMP_HEIGHT) return 0;
    let timeAbove = T * Math.sqrt(1 - needRise / JUMP_HEIGHT);
    let crossTime = (player.bbox.w + (SPR_SIZE - 8)) / obsSpeedPx();
    return Math.max(0, (timeAbove - crossTime) / 2);
}

//////////////////  RENDER FUNCTIONS  ////////////////////

function renderMainGame(){
	ctx.save();
	//ctx.translate(-camera.x, -camera.y);		//camera
	ctx.clearRect(0, 0, canvas.width, canvas.height);

	//background
	// ctx.fillStyle = "#dedede";
	// ctx.fillRect(0,0,canvas.width, canvas.height);

    ctx.drawImage(bgIMG, 0, 0, canvas.width, canvas.height);

    // ctx.fillStyle = "#00ff00";
    // ctx.fillRect(0,GROUND_Y,canvas.width,100);

    // render the ground
    // ctx.fillStyle = "#F00";
    ctx.fillRect(0,GROUND_Y,canvas.width,2)

    // beat pulse under the player: flashes when you should press jump
    if(!aud.paused && SONG_BPM > 0){
        let phase = ((songTime() / beatSec()) % 1 + 1) % 1;
        let pulse = Math.max(0, 1 - phase * 4);
        ctx.fillStyle = "rgba(255,200,0," + pulse + ")";
        ctx.fillRect(player.x - 10, GROUND_Y + 4, player.w + 20, 6);
    }

	/*   add draw functions here  */
    if(player.img != null) {
        if(player.cooldown){
            ctx.globalAlpha = 0.5;
            ctx.fillStyle = "#560000"; // red color to indicate cooldown
        }
        ctx.drawImage(player.img, player.x+player.img_offset.x, player.y+player.img_offset.y, SPR_SIZE*2,SPR_SIZE*2);
        ctx.globalAlpha = 1; // reset alpha after drawing
    }

    // draw all obstacles
    ctx.fillStyle = "#2200ff";
    ALL_OBSTACLES.forEach(function(obs) {
        if(obs.img != null) {
            obs.render(ctx, 1.5); // draw obstacles at 1.5x size
        }else{
            ctx.fillRect(obs.x, obs.y, obs.w, obs.h);
        }
    });

    // draw stars based on star chance
    ALL_STARS.forEach(function(star) {
        if(star.img != null && star.alive) {
            star.render(ctx, 1.5); // draw obstacles at 1.5x size
        }else{
            ctx.fillRect(star.x, star.y, star.w, star.h);
        }
    });


    // fonts setting
    ctx.fillStyle = "#5F3B36";
    ctx.textAlign = "left";
    ctx.textBaseline = "top";

    // song title
    // ctx.font = "32px Squartiqa, Impact, sans-serif";
    // ctx.fillText("Song: " + SONG_NAME, 10, 10);

    // level
    ctx.font = "24px Squartiqa, Impact, sans-serif";
    ctx.fillText("Level: " + HARDNESS, 10, 10);

    // streak amount
    ctx.font = "24px Squartiqa, Impact, sans-serif";
    ctx.fillText("Streak: " + streak, 10, 50);

    // current jumps in a row
    ctx.fillStyle = "#0008ff";
    ctx.textAlign = "center";
    ctx.font = "24px Squartiqa, Impact, sans-serif";
    ctx.fillText("Jumps: " + good_jumps, (canvas.width/2), 10);

    // star count
    ctx.textAlign = "left";
    ctx.fillStyle = "#5F3B36";
    ctx.drawImage(starIMG, canvas.width-200, 8, 32, 32);
    ctx.font = "24px Squartiqa, Impact, sans-serif";
    ctx.fillText(stars_collected, canvas.width-160, 10);

    ctx.drawImage(frenzyStarIMG, canvas.width-110, 8, 32, 32);
    ctx.font = "24px Squartiqa, Impact, sans-serif";
    ctx.fillText(frenzy_stars_collected, canvas.width-70, 10);

    // score
    ctx.font = "24px Squartiqa, Impact, sans-serif";
    ctx.fillText("Score: " + song_score, canvas.width-200, 50);

    if(songLoading){
        ctx.textAlign = "center";
        ctx.font = "32px Squartiqa, Impact, sans-serif";
        ctx.fillText("Loading song...", canvas.width / 2, canvas.height / 2 - 40);
    }


    // DEBUG: show the current beat #
    ctx.fillStyle = "#fff";
    ctx.font = "bold 24px Arial";
    // ctx.fillText("Beat #: " +  (nextBeat-4), canvas.width/2, canvas.height-50);


    // DEBUG: render the bounding boxes of all objects

    // debug render the bounding boxes of all objects
    if(DEBUG_BBOX){
        ALL_OBJS.forEach(function(obj) {
            if(!obj)
                return;
            ctx.strokeStyle = "#ff0000";
            ctx.strokeRect(obj.bbox.x + obj.x, obj.bbox.y + obj.y, obj.bbox.w, obj.bbox.h);
        });

        ctx.strokeStyle = "#0000ff";
        ctx.strokeRect(player.bbox.x + player.x, player.bbox.y + player.y, player.bbox.w, player.bbox.h);

    }


	ctx.restore();
}

// show the main menu
function renderMainMenu(){
    // for now show the level selection (TODO: change the play, settings, etc.)
    renderLevelSelect();
}

// show the level selection screen
// (the song cards + arrows are HTML in #levelSelectOuter, overlaid on the canvas;
//  the canvas only draws the background and the title underneath them)
var LS_SETTINGS = {
    song_screen : 0,        // which page of songs is showing
    per_page : 6,           // 2 rows of 3
    per_row : 3
}

var songLoading = false;    // true while the picked song's mp3 is being downloaded/decoded

function renderLevelSelect(){
    ctx.drawImage(bgCoinIMG, 0, 0, canvas.width, canvas.height);
    ctx.globalAlpha = 0.5;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.globalAlpha = 1.0;

    ctx.fillStyle = "#5F3B36";

    ctx.font = "36px Squartiqa, Impact, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "alphabetic";
    ctx.fillText("LEVEL SELECTION", canvas.width / 2, 48);
}

function songPageCount(){
    return Math.max(1, Math.ceil(Object.keys(SONG_LIST_DATA).length / LS_SETTINGS.per_page));
}

// fill the overlay with the current page of 6 songs
function buildSongPage(){
    let song_names = Object.keys(SONG_LIST_DATA);
    let pages = songPageCount();
    LS_SETTINGS.song_screen = Math.min(Math.max(0, LS_SETTINGS.song_screen), pages - 1);

    let rows = document.querySelectorAll("#levelSelectInner .songRow");
    rows.forEach(r => r.innerHTML = "");

    let first = LS_SETTINGS.song_screen * LS_SETTINGS.per_page;
    for(let i = 0; i < LS_SETTINGS.per_page; i++){
        let card = document.createElement("div");
        card.className = "song";

        let name = song_names[first + i];
        if(name === undefined){
            card.classList.add("empty");        // placeholder so the grid keeps its shape
        }else{
            let title = document.createElement("div");
            title.className = "songTitle";
            title.textContent = name;
            let artist = document.createElement("div");
            artist.className = "songArtist";
            artist.textContent = SONG_LIST_DATA[name].artist || "";
            card.appendChild(title);
            card.appendChild(artist);
            card.addEventListener("click", function(){ selectSong(name); });
        }
        rows[Math.floor(i / LS_SETTINGS.per_row)].appendChild(card);
    }

    // only show the arrows when there's a page to go to
    document.getElementById("prevSet").classList.toggle("disabled", LS_SETTINGS.song_screen <= 0);
    document.getElementById("nextSet").classList.toggle("disabled", LS_SETTINGS.song_screen >= pages - 1);
    document.getElementById("pageLabel").textContent = "Page " + (LS_SETTINGS.song_screen + 1) + " / " + pages;


    // if not on the level select
    toggleMenu();
}

// toggle showing the song select menu
function toggleMenu(){
    if(game_state == "level select"){
        document.getElementById("levelSelectOuter").style.display = "flex";
        document.getElementById("endMenuOuter").style.display = "none";
        document.getElementById("gameOuter").style.display = "none";
    }else if(game_state == "end screen"){
        document.getElementById("levelSelectOuter").style.display = "none";
        document.getElementById("endMenuOuter").style.display = "flex";
        document.getElementById("gameOuter").style.display = "none";
    }else if(game_state == "main game"){
        document.getElementById("levelSelectOuter").style.display = "none";
        document.getElementById("endMenuOuter").style.display = "none";
        document.getElementById("gameOuter").style.display = "block";
    }else{
        document.getElementById("levelSelectOuter").style.display = "none";
        document.getElementById("endMenuOuter").style.display = "none";
        document.getElementById("gameOuter").style.display = "none";
    }
}

// dir = -1 for the left arrow, +1 for the right arrow
function changeSongPage(dir){
    LS_SETTINGS.song_screen += dir;
    buildSongPage();
}

// show/hide the song selection overlay
function showLevelSelect(show){
    document.getElementById("levelSelectOuter").classList.toggle("hidden", !show);
}

// play the song again
function repeatSong(){
    if(SONG_NAME){
        selectSong(SONG_NAME);
    }
}

// go to the song selection screen
function gotoSongSelect(){
    console.log("Going to song select screen");
    game_state = "level select";
    toggleMenu();
}

// go to the main menu
function gotoMainMenu(){
    game_state = "main menu";
    toggleMenu();
}

// a song card (or the dropdown) was clicked: load it and switch to the game
function selectSong(song_name){
    if(!SONG_LIST_DATA[song_name])
        return;

    

    // document.getElementById("songSelect").value = song_name;   // keep the dropdown in sync
    ALL_OBSTACLES = [];
    ALL_STARS = [];
    stars_generated = 0;
    stars_collected = 0;
    song_score = 0;
    total_jumps = 0;
    streak = 0;
    good_jumps = 0;
    ALL_OBJS = [player];
    GAME_OVER = true;           // no obstacles until the song actually starts
    songLoading = true;

    game_state = "main game";
    showLevelSelect(false);
    loadSong(song_name, true);  // starts the music + resets the map once decoded

    console.log("Selected song:", song_name + " stars: " + MAX_STAR_AMT);

    // change the song title
    document.getElementById("songTitleArea").innerHTML = SONG_LIST_DATA[song_name].title || "(Pick a song!)";

    // change the menu as needed
    toggleMenu();
}

function testEndScreen(){
    game_state = "end screen";
    toggleMenu();
    stars_collected = Math.floor(Math.random() * 20) + 4;
    frenzy_stars_collected = Math.floor(Math.random() * 20) + 1;
    console.log("All stars: " + (stars_collected + frenzy_stars_collected));
    score = Math.floor(Math.random() * 1000);
    streak = Math.floor(Math.random() * 50);

    // TODO: store the high score in local storage or a database
    // for now say they beat the highscore
}

// show the end screen
function renderEndScreen(){
    ctx.drawImage(document.getElementById("winIMG"), 0, 0, canvas.width, canvas.height);

    ctx.globalAlpha = 0.5;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.globalAlpha = 1.0;

    ctx.fillStyle = "#5F3B36";
    ctx.font = "40px Squartiqa";
    ctx.textAlign = "center";
    ctx.fillText("YOU WIN!!!", canvas.width / 2, 50);
    
    let box_dimensions = {w: canvas.width * 0.8, h: 90};
    ctx.fillStyle="#0000FF";

    let box_offset = {x: (canvas.width - box_dimensions.w)/2, y: 70};
    // ctx.fillRect(box_offset.x, box_offset.y, box_dimensions.w, box_dimensions.h);

    
    // draw the stars collected with frenzy stars at the back
    let num_stars = stars_collected + frenzy_stars_collected;
    let overall_max_stars = 50;
    let max_rows = 3;

    let stars_per_row = Math.ceil(overall_max_stars / max_rows);
    let star_h, star_w;

    if (num_stars < stars_per_row) {
        star_h = box_dimensions.h;
        star_w = box_dimensions.w / stars_per_row;
    } else{
        star_h = box_dimensions.h / max_rows;
        star_w = box_dimensions.w / stars_per_row;
    }

    if (star_w < star_h) {
        star_h = star_w;
    } else {
        star_w = star_h;
    }

    // let star_offset = (box_dimensions.w - ( * star_w)) / 2;
    let star_offset = 0;

    let full_rows = Math.floor(num_stars / stars_per_row);

    for(let i = 0; i < num_stars; i++){
        let col = i % stars_per_row;
        let row = Math.floor(i / stars_per_row);

        if(row < full_rows) star_offset = 0;
        else star_offset = (box_dimensions.w - (num_stars % stars_per_row) * star_w) / 2;

        let x = box_offset.x + star_offset + (col * star_w);
        let y = box_offset.y + (row * star_h);
        if(i < stars_collected){
            ctx.drawImage(document.getElementById("starIMG"), x, y, star_w, star_h);
            // console.log(star_w + " " + star_h);
        }else{
            ctx.drawImage(document.getElementById("frenzyStarIMG"), x, y, star_w, star_h);
            // console.log(star_w + " " + star_h);
        }
    }


    ctx.fillStyle = "#5F3B36";
    ctx.font = "24px Squartiqa";
    ctx.textAlign = "center";
    ctx.fillText(`Score: ${song_score}`, canvas.width / 2, canvas.height / 2 - 10);
    ctx.fillText(`Streak: ${streak}`, canvas.width / 2, canvas.height / 2 + 20);


    ctx.drawImage(document.getElementById("newHighScoreIMG"), canvas.width/2 - 150, canvas.height/2 + 20, 300, 100);

}





// changes what gets rendered based on the game state
function render(){
    if (game_state == "main game")
        renderMainGame();
    else if(game_state == "main menu")
        renderMainMenu();
    else if(game_state == "end screen")
        renderEndScreen();
    else if(game_state == "level select")
        renderLevelSelect();
}


//////////////  UPDATE FUNCTION   //////////////////

function update(){
    let t = songTime();
    let standY = GROUND_Y - player.h;

    // check if song is finished, and if so, switch to the end screen
    if(aud.ended && game_state == "main game"){
        game_state = "end screen";
        GAME_OVER = true;
        toggleMenu();
    }

    // jump (starts at the moment the key was pressed, not the next frame)
    if(jumpQueued !== null){
        if(!player.jumping){
            player.jumping = true;
            player.jumpStart = jumpQueued;
            custom_beat_mark.push(jumpQueued);

            // how close to the beat was it?
            let b = beatSec();
            lastJumpError = jumpQueued - Math.round(jumpQueued / b) * b;
        }
        jumpQueued = null;
    }

    // jump arc: exact parabola from the jump start time (frame-rate independent)
    // height(τ) = 4H·(τ/T)·(1 − τ/T), peaks at H when τ = T/2
    if(player.jumping){
        let T = airTime();
        let u = (t - player.jumpStart) / T;
        if(u >= 1 || u < 0 || aud.paused){
            player.jumping = false;
            player.y = standY;
        }else{
            player.y = standY - 4 * JUMP_HEIGHT * u * (1 - u);
        }
    }else{
        player.y = standY;
    }

    scheduleObstacles(t);

    // move the obstacles + check collisions
    if(!GAME_OVER){
        ALL_OBSTACLES.forEach(function(o){
            o.update(t);

            // if touching player, register a hit and apply cooldown
            if(!o.hit && isColliding(player,o)){
                o.hit = true;
                if(!player.cooldown){
                    hits++;
                    good_jumps = 0;

                    player.cooldown = true;
                    setTimeout(function(){
                        player.cooldown = false;
                    }, 1000); // 1 second cooldown
                }
            }else if(!o.passed && o.x + o.bbox.x + o.bbox.w < player.x + player.bbox.x){
                o.passed = true;
                if(o.hit)
                    return;
                good_jumps++;
                total_jumps++; // increment total jumps for the song
                if (good_jumps > streak)
                    streak = good_jumps;

                if(good_jumps > 0 && good_jumps % UP_LEVEL_CT == 0){
                    HARDNESS++; // increase hardness every UP_LEVEL_CT good jumps
                    if(HARDNESS > 3){
                        HARDNESS = 3; // cap the maximum hardness
                    }
                }
            }
        });
        ALL_OBSTACLES = ALL_OBSTACLES.filter(o => o.alive);


        // any stars
        ALL_STARS.forEach(function(s){
            s.update(t);

            // if touching player, register a hit and apply cooldown
            if(!s.hit && isColliding(player,s) && !player.cooldown){
                if(typeof s === "object" && s instanceof FrenzyStar){
                    frenzy_stars_collected++;
                }else{
                    stars_collected++;
                }
                s.hit = true; // mark the star as collected
                s.alive = false;
                
            }else if(!s.passed && s.x + s.bbox.x + s.bbox.w < player.x + player.bbox.x){
                s.passed = true;
            }
        });
        ALL_STARS = ALL_STARS.filter(s => s.alive);
    
        // calculate the current song score based on total jumps, streak, and stars collected
        song_score = total_jumps + (streak*2) + (stars_collected*3) + (frenzy_stars_collected*10);
    }


    // reduce the level until game over
    if(hits >= 3){
        if(HARDNESS == 1 && !player.invincible){
            // GAME_OVER = true;    // if the player dies, game over
        }else{
            hits = 0; // reset hits for non-hard mode
            HARDNESS--; // reset hardness for non-hard mode
            if (HARDNESS < 1)
                HARDNESS = 1;
            good_jumps = 0; // reset good jumps for non-hard mode
        }
    }
}

//////////////   GAME LOOP FUNCTIONS   //////////////////

// toggle pause
function togglePause(){
    game_paused = !game_paused;
    document.getElementById("gameOuter").classList.toggle("paused");
    document.getElementById("pauseBtn").classList.toggle("paused");
    document.getElementById("pauseMSG").classList.toggle("show");

    // pause music and everything else
    if(game_paused)
        aud.pause();
    else
        aud.play();
}

//game initialization function
function init(){
    player.img = document.getElementById("player1IMG");
    player.invincible = document.getElementById("invincible").checked;

    audio_init();
    toggleMenu();
}

function resetMap(){
    GAME_OVER = false;
    ALL_OBSTACLES = [];
    ALL_OBJS = [player];
    player.x = 100;
    player.y = GROUND_Y - player.h;
    player.jumping = false;
    jumpQueued = null;
    resyncBeatSchedule();
}

var levelText = document.getElementById("level");
var goodJumpsText = document.getElementById("good_jumps");
var hitsText = document.getElementById("hits");

document.getElementById("offsetMusic").addEventListener("input", function(){
    musicOffset = parseFloat(this.value);
    ALL_OBSTACLES = [];
    resyncBeatSchedule();
});


//main game loop
function main(){
	requestAnimationFrame(main);
	canvas.focus();

	//panCamera();
    if(!game_paused)
        update();
	render();
    renderBEAT();

	//keyboard ticks
	// var akey = anyKey();
	// if(akey && kt == 0){
	// 	kt = setInterval(function(){keyTick+=1}, 75);
	// }else if(!akey){
	// 	clearInterval(kt);
	// 	kt = 0;
	// 	keyTick=0;
	// }


	if(song != null)
		marker = (aud.currentTime * (canvas.width-2*offsetX) / aud.duration)

	if(!aud.paused){
		songMark = (aud.currentTime/aud.duration);
	}

    // the player's tapped tempo from their last few jumps (song times are in seconds)
    let calculatedBPM = 0;
    let n = custom_beat_mark.length;
    if(n > 1){
        let first = Math.max(0, n - 5);
        let avgInterval = (custom_beat_mark[n-1] - custom_beat_mark[first]) / (n - 1 - first);
        if(avgInterval > 0)
            calculatedBPM = Math.round(60 / avgInterval);
    }


    // reset
    if(keys[reset_key]){
        resetMap();
    }

	//debug
	var settings = "Song BPM: " + SONG_BPM;
    settings += " | Beat: " + Math.floor(songTime() / beatSec());
    settings += " | Your tempo: " + calculatedBPM;
    if(lastJumpError !== null)
        settings += " | Last jump: " + (lastJumpError >= 0 ? "+" : "") + Math.round(lastJumpError * 1000) + "ms";
    settings += " | Window: ±" + Math.round(timingWindow() * 1000) + "ms";

    levelText.innerHTML = "Level: " + HARDNESS;
    goodJumpsText.innerHTML = "Good Jumps: " + good_jumps;
    hitsText.innerHTML = "Hits: " + hits;

	document.getElementById('debug').innerHTML = settings;
}


// key events
var keyTick = 0;
var kt = null;

function anyKey(){
	return anyMoveKey() || anyActionKey();
}

//check if any directional key is held down
function anyMoveKey(){
	return (keys[upKey] || keys[downKey] || keys[leftKey] || keys[rightKey])
}

function anyActionKey(){
	return (keys[a_key] || keys[b_key]);
}

var jumpDown = false;


/////////////////   HTML5 FUNCTIONS  //////////////////

//determine if valud key to press
document.body.addEventListener("keydown", function (e) {
	if(inArr(moveKeySet, e.code)){
		keys[e.code] = true;
	}else if(inArr(actionKeySet, e.code)){
		// one jump per press (holding space no longer auto-jumps), timed at the key press
		if(e.code == space_key && !e.repeat){
			jumpQueued = songTime();
            jumpDown = true;
        }
		keys[e.code] = true;
	}
});


// touchscreen down
document.body.addEventListener("pointerdown", function (e) {
    if(game_state == "main game" && !e.repeat){
        jumpQueued = songTime();
        jumpDown = true;
    }
        
});

//check for key released
document.body.addEventListener("keyup", function (e) {
	if(inArr(moveKeySet, e.code)){
		keys[e.code] = false;
	}else if(inArr(actionKeySet, e.code)){
		keys[e.code] = false;
	}
    if (e.code == space_key)
        jumpDown = false;
});

//check for key released
document.body.addEventListener("pointerup", function (e) {
	jumpDown = false;
});

//prevent scrolling with the game
window.addEventListener("keydown", function(e) {
    if(inArr(moveKeySet, e.code) || (e.code === 'Space' && e.target === document.body)) {
        e.preventDefault();
    }
}, false);


// prevent double click zoom
document.addEventListener('dblclick', function(event) {
  event.preventDefault();
}, { passive: false });



main();
