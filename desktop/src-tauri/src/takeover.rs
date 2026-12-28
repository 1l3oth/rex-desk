// After an update the old server can still be closing when the new one starts. It keeps the data folder until it is done, so the new
// one gives up at once ("already running"). The window then watches the old one and starts the new one again as soon as it is gone.
// It starts nothing while the old one is there, and runtime.lock still decides (src/one-desk.js): never two servers on one folder.
use std::time::{Duration, Instant};

pub trait Desk {
    fn answers(&mut self) -> bool;
    // The server this window started has ended.
    fn ended(&mut self) -> bool;
    // Did it end because another one has the data folder?
    fn refused(&mut self) -> bool;
    // Is that other one still there? What cannot be found out counts as yes.
    fn held(&mut self) -> bool;
    fn start(&mut self) -> Result<(), String>;
    // What the start page shows. Empty: nothing any more.
    fn say(&mut self, text: &str);
}

pub enum End { Open, Crashed, TooLong, StillHeld, NotStarted(String) }

pub struct Waits {
    // For a server that starts, each time it is started.
    pub start: Duration,
    // For the old one to go. None: for as long as it takes.
    pub old: Option<Duration>,
    // Before the start page says that another one is there.
    pub quiet: Duration,
    pub look: Duration,
}
// Two programs that do not agree on whose folder it is must not start servers for ever.
const TRIES: u32 = 20;

pub fn wait(desk: &mut impl Desk, waits: &Waits, held_text: &str) -> End {
    let (mut since, mut tries, mut told) = (Instant::now(), 0, false);
    let mut refused: Option<Instant> = None;
    loop {
        if desk.answers() {
            if told { desk.say(""); }
            return End::Open;
        }
        if refused.is_none() && desk.ended() {
            if !desk.refused() { return End::Crashed; }
            refused = Some(Instant::now());
        }
        match refused {
            Some(_) if !desk.held() => {
                if tries == TRIES { return End::StillHeld; }
                // A little longer each time, for the case that it is refused again.
                std::thread::sleep(waits.look * tries);
                tries += 1;
                if let Err(why) = desk.start() { return End::NotStarted(why); }
                if told { desk.say(""); }
                (refused, told, since) = (None, false, Instant::now());
            }
            Some(at) => {
                if waits.old.is_some_and(|most| at.elapsed() >= most) { return End::StillHeld; }
                if !told && at.elapsed() >= waits.quiet { desk.say(held_text); told = true; }
            }
            None => if since.elapsed() >= waits.start { return End::TooLong; }
        }
        // Asking Windows who is there starts a program each time: not too often on a slow disk.
        std::thread::sleep(if refused.is_some() { waits.look * 4 } else { waits.look });
    }
}

// An open window looks every two seconds whether its server answers. This counts the looks without an answer.
#[derive(Default)]
pub struct Silence { looks: u32, was_gone: bool }
impl Silence {
    // A short silence means nothing.
    pub fn counts(&mut self) -> bool { self.looks += 1; self.looks >= 4 }
    pub fn long(&self) -> bool { self.looks >= 150 }
    // Whether to start the server now: as soon as it is gone, however long it took to close, and then once a minute.
    // One that is there and says nothing is started again after five minutes.
    pub fn start(&mut self, there: bool) -> bool {
        if there { return self.looks % 150 == 0; }
        !std::mem::replace(&mut self.was_gone, true) || self.looks % 30 == 0
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // One look takes a millisecond here. gone_at: the look at which the old server is gone.
    #[derive(Default)]
    struct Pretend { looks: u32, gone_at: u32, refuses: u32, starts: u32, up_at: Option<u32>, crashes: bool, never_up: bool, said: Vec<String>, both: bool }
    impl Pretend {
        fn there(&self) -> bool { self.looks < self.gone_at }
    }
    impl Desk for Pretend {
        fn answers(&mut self) -> bool { self.looks += 1; self.up_at.is_some_and(|at| self.looks >= at) }
        fn ended(&mut self) -> bool { self.starts == 0 || self.starts < self.refuses || self.crashes }
        fn refused(&mut self) -> bool { !self.crashes }
        fn held(&mut self) -> bool { self.there() }
        fn start(&mut self) -> Result<(), String> {
            self.both |= self.there();
            self.starts += 1;
            if self.starts >= self.refuses && !self.never_up { self.up_at = Some(self.looks + 3); }
            Ok(())
        }
        fn say(&mut self, text: &str) { self.said.push(text.into()); }
    }
    fn waits(start: u64, old: Option<u64>, quiet: u64) -> Waits {
        Waits { start: Duration::from_millis(start), old: old.map(Duration::from_millis), quiet: Duration::from_millis(quiet), look: Duration::from_millis(1) }
    }

    #[test]
    fn an_old_server_that_closes_slowly_is_followed_by_a_new_one_at_once() {
        let mut desk = Pretend { gone_at: 60, refuses: 1, ..Default::default() };
        assert!(matches!(wait(&mut desk, &waits(60000, Some(60000), 60000), "held"), End::Open));
        assert_eq!((desk.starts, desk.both), (1, false), "started once, and only when the old one was gone");
        assert!(desk.looks < 70, "{} looks", desk.looks);
        assert!(desk.said.is_empty(), "nothing is said of a short wait");
    }

    #[test]
    fn a_long_wait_is_told_and_taken_back_and_does_not_end_the_window() {
        let mut desk = Pretend { gone_at: 80, refuses: 1, ..Default::default() };
        assert!(matches!(wait(&mut desk, &waits(60000, None, 5), "held"), End::Open));
        assert_eq!(desk.said, ["held", ""]);
        assert!(!desk.both);
    }

    #[test]
    fn an_old_server_that_never_goes_gets_no_second_one_beside_it() {
        let mut desk = Pretend { gone_at: u32::MAX, refuses: 1, ..Default::default() };
        assert!(matches!(wait(&mut desk, &waits(60000, Some(40), 60000), "held"), End::StillHeld));
        assert_eq!(desk.starts, 0);
    }

    #[test]
    fn a_new_server_that_is_refused_again_is_not_started_for_ever() {
        let mut desk = Pretend { refuses: 3, ..Default::default() };
        assert!(matches!(wait(&mut desk, &waits(60000, None, 60000), "held"), End::Open));
        assert_eq!(desk.starts, 3);
        let mut desk = Pretend { refuses: u32::MAX, ..Default::default() };
        assert!(matches!(wait(&mut desk, &waits(60000, None, 60000), "held"), End::StillHeld));
        assert_eq!(desk.starts, TRIES);
    }

    // The looks at which the server is started, when it is gone from this look on.
    fn starts(gone_from: u32, looks: u32) -> Vec<u32> {
        let mut silence = Silence::default();
        (1..=looks).filter(|&look| silence.counts() && silence.start(look < gone_from)).collect()
    }

    #[test]
    fn an_open_window_starts_its_server_as_soon_as_it_is_gone() {
        assert_eq!(starts(1, 65), [4, 30, 60], "gone at once");
        assert_eq!(starts(7, 65), [7, 30, 60], "closed slowly: not only at the 30th look");
        assert_eq!(starts(u32::MAX, 310), [150, 300], "there, and says nothing");
    }

    #[test]
    fn a_server_that_crashes_or_hangs_is_told_as_before() {
        let mut desk = Pretend { crashes: true, ..Default::default() };
        assert!(matches!(wait(&mut desk, &waits(60000, None, 60000), "held"), End::Crashed));
        assert_eq!(desk.starts, 0);
        let mut desk = Pretend { never_up: true, ..Default::default() };
        assert!(matches!(wait(&mut desk, &waits(30, None, 60000), "held"), End::TooLong));
        assert_eq!(desk.starts, 1);
    }
}
