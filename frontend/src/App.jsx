import {Routes, Route ,Navigate} from "react-router";
import { useDispatch, useSelector } from 'react-redux';
import { checkAuth } from "./authSlice";
import { lazy, Suspense, useEffect } from "react";
import { fetchUserState } from "./userslice";
import { fetchProblems } from "./problemslice";
import IncomingChatPopup from "./component/IncomingChatPopup"; 
import socket, { socketConfigured } from "./utils/socket";

const Login = lazy(() => import("./pages/Login"));
const Signup = lazy(() => import("./pages/Signup"));
const Homepage = lazy(() => import("./pages/Homepage"));
const LandingPage = lazy(() => import("./pages/LandingPage"));
const ProblemPage = lazy(() => import("./pages/editor"));
const Admin = lazy(() => import("./pages/admin"));
const AdminPanel = lazy(() => import("./component/creat"));
const DSAVisualizer = lazy(() => import("./pages/visu"));
const Explore = lazy(() => import("./pages/expore"));
const ProfilePage = lazy(() => import("./pages/ProfilePage"));
const Community = lazy(() => import("./pages/connect"));
const CommunityPostDetail = lazy(() => import("./pages/Communitypostdetail"));
const Contest = lazy(() => import("./pages/context"));
const AdminVideo = lazy(() => import("./component/adminvideo"));
const AdminUpload = lazy(() => import("./component/Adminupload"));
const ArenaChat = lazy(() => import("./component/discord"));
const Updateproblem = lazy(() => import("./component/updateproblem"));
const AdminUpdate = lazy(() => import("./component/Adminupdate"));
const DuelLobby = lazy(() => import("./pages/DuelLobby"));
const DuelPage = lazy(() => import("./pages/DuelPage"));
const DuelLeaderboard = lazy(() => import("./pages/DuelLeaderboard"));
const DuelSpectate = lazy(() => import("./pages/Duelspectate"));
const ContestDetail = lazy(() => import("./component/Contestdetail"));
const AdminCreateContest = lazy(() => import("./component/creatcontest"));
const AdminManageContests = lazy(() => import("./component/managecontext"));
const ContestProblemEditor = lazy(() => import("./component/Contestproblemeditor"));
const CheatSheet = lazy(() => import("./component/cheatsheet"));
const AdminListPage = lazy(() => import("./pages/AdminListPage"));
const TimeComplexityVisualizer = lazy(() => import("./component/complexity"));
const ChatRoomPage = lazy(() => import("./pages/chatroompage"));
const ManageColleges = lazy(() => import("./component/Managecolleges"));
const CollegeAdminDashboard = lazy(() => import("./pages/Collegeadmindashboard"));
const RegisterCollege = lazy(() => import("./component/Registercollege"));
const CollegeRequests = lazy(() => import("./pages/Collegerequests"));
const MakeAdmin = lazy(() => import("./component/MakeAdmin"));
const CollegeLeaderboard = lazy(() => import("./pages/Collegeleaderboard"));
const RoadmapExplorer = lazy(() => import("./pages/roadmap"));
const McqContestCreate = lazy(() => import("./component/Mcqcontestcreate"));
const McqContestPlay = lazy(() => import("./component/Mcqcontestplay"));
const AdminManageMcqContests = lazy(() => import("./component/AdminManageMcqContests"));
const DesignProblemsPage = lazy(() => import("./pages/Designproblemspage"));
const DesignSolvePage = lazy(() => import("./pages/Designsolvepage"));
const Compiler = lazy(() => import("./pages/Compiler"));

function RouteLoadingFallback() {
  return (
    <div role="status" aria-live="polite" style={{ minHeight: "50vh", display: "grid", placeItems: "center" }}>
      Loading...
    </div>
  );
}
function App(){
  const dispatch = useDispatch();
  const { isAuthenticated, user } = useSelector((state) => state.auth);

  // connect socket + mark user online once authenticated
  useEffect(() => {
    if (!socketConfigured || !isAuthenticated || !user?._id) return;

    socket.connect();
    socket.on("connect", () => {
      socket.emit("user:online", { userId: user._id, role: user.role });
    });

    return () => {
      socket.off("connect");
      socket.disconnect();
    };
  }, [isAuthenticated, user?._id, user?.role]);

  // check initial authentication (runs once on app load)
  useEffect(() => {
    dispatch(checkAuth());
  }, [dispatch]);

  // fetch user state + problems whenever auth status becomes true
  // (this re-runs right after login, so data shows without needing a refresh)
  useEffect(() => {
    if (isAuthenticated) {
      dispatch(fetchUserState());
      dispatch(fetchProblems());
    }
  }, [dispatch, isAuthenticated]);

  return(
  <>
  {isAuthenticated && (user?.role === "CollageAdmin" || user?.role === "Admin") && <IncomingChatPopup />}
    <Suspense fallback={<RouteLoadingFallback />}>
    <Routes>
      <Route path="/" element={isAuthenticated ? <Homepage /> : <LandingPage />}></Route>
      <Route path="/login" element={isAuthenticated?<Navigate to="/" />:<Login></Login>}></Route>
      <Route path="/signup" element={isAuthenticated?<Navigate to="/" />:<Signup></Signup>}></Route>
      <Route path="/problem/:problemId" element={<ProblemPage></ProblemPage>}></Route>
    <Route path="/profile/:userId" element={<ProfilePage></ProfilePage>}></Route>
        <Route path="/admin" element={isAuthenticated && user?.role == 'Admin' ? <Admin /> : <Navigate to="/" />} />
      <Route path="/admin/create" element={isAuthenticated && user?.role === 'Admin' ? <AdminPanel /> : <Navigate to="/" />} />
      <Route path="/explore/dsa-visualizer" element={<DSAVisualizer></DSAVisualizer>}></Route>
      <Route path="/explore" element={<Explore></Explore>}></Route>
      <Route path="/contest" element={<Contest></Contest>}></Route>
      <Route path="/admin/video" element={<AdminVideo></AdminVideo>}></Route>
      <Route path="/admin/upload/:problemId" element={<AdminUpload></AdminUpload>}/>
      <Route path="/arechat" element={<ArenaChat/>}></Route>
      <Route path="/admin/update" element={<Updateproblem></Updateproblem>}></Route>
      <Route path="/admin/update/:problemId" element={<AdminUpdate></AdminUpdate>}/>
      <Route path="/duel" element={ <DuelLobby />} />
     <Route path="/duel/:roomCode" element={<DuelPage />} />
     <Route path="/duel/watch/:roomCode" element={<DuelSpectate />} />
    <Route path="/duel/leaderboard" element={<DuelLeaderboard />} />
    <Route path="/contest/:contestId" element={<ContestDetail></ContestDetail>}></Route>
    {/* Create/Manage contest — shared between platform Admin and CollageAdmin.
        Was previously unguarded; a CollageAdmin can now create/manage their
        own college's contests here too, per the backend college-scoping. */}
    <Route path="/admin/contest/create" element={isAuthenticated && (user?.role === 'Admin' || user?.role === 'CollageAdmin') ? <AdminCreateContest></AdminCreateContest> : <Navigate to="/" />}></Route>
    <Route path="/admin/contest/manage" element={isAuthenticated && (user?.role === 'Admin' || user?.role === 'CollageAdmin') ? <AdminManageContests></AdminManageContests> : <Navigate to="/" />}></Route>
    <Route path="/contest/:contestId/problem/:problemId" element={<ContestProblemEditor></ContestProblemEditor>}></Route>
    <Route path="/explore/cheatsheet" element={<CheatSheet></CheatSheet>}></Route>
    <Route path="/explore/complexity" element={<TimeComplexityVisualizer></TimeComplexityVisualizer>}></Route>
    <Route path="/explore/talkadmin" element={<AdminListPage /> } />
    <Route path="/chat/:roomName" element={isAuthenticated ? <ChatRoomPage /> : <Navigate to="/login" />} />
    <Route path="/admin/makeadmin" element={<MakeAdmin></MakeAdmin>}></Route>
    {/* -- college feature -- */}
    {/* Platform admin: browse every registered college + its admin details */}
    <Route path="/admin/colleges" element={isAuthenticated && user?.role === 'Admin' ? <ManageColleges /> : <Navigate to="/" />} />
    {/* Platform admin: onboard a new college (uses the admin-only POST /collage, not the public /collage/register) */}
    <Route path="/admin/colleges/register" element={isAuthenticated && user?.role === 'Admin' ? <RegisterCollege /> : <Navigate to="/" />} />
    {/* Platform admin: review self-service registration requests from the public Signup page popup, approve/reject them */}
    <Route path="/admin/colleges/requests" element={isAuthenticated && user?.role === 'Admin' ? <CollegeRequests /> : <Navigate to="/" />} />
    {/* Platform admin: drill into one college's dashboard (view-only lens on someone else's college) */}
    <Route path="/admin/colleges/:collegeId" element={isAuthenticated && user?.role === 'Admin' ? <CollegeAdminDashboard /> : <Navigate to="/" />} />
    {/* Platform admin: drill into one college's leaderboard */}
    <Route path="/admin/colleges/:collegeId/leaderboard" element={isAuthenticated && user?.role === 'Admin' ? <CollegeLeaderboard /> : <Navigate to="/" />} />
    {/* College admin: their own college's dashboard (collegeId comes from their own user record) */}
    <Route path="/collegeadmin" element={isAuthenticated && user?.role === 'CollageAdmin' ? <CollegeAdminDashboard /> : <Navigate to="/" />} />
    {/* College leaderboard - any authenticated college member (student or
        CollageAdmin) viewing their OWN college; collegeId is resolved
        inside CollegeLeaderboard.jsx via the user's profile. Platform Admin
        is excluded here since they aren't tied to a single college - they
        use /admin/colleges/:collegeId/leaderboard above instead. */}
    <Route path="/collegeadmin/leaderboard" element={isAuthenticated && user?.role !== 'Admin' ? <CollegeLeaderboard /> : <Navigate to="/" />} />
    <Route path="/community" element={<Community />} />
<Route path="/community/post/:id" element={<CommunityPostDetail />} />
<Route path="/explore/roadmap" element={<RoadmapExplorer></RoadmapExplorer>}></Route>
<Route path="/admin/mcq-contest/create" element={<McqContestCreate />} />
<Route path="/mcq-contest/:id" element={<McqContestPlay />} />
<Route path="/admin/mcq-contest/manage" element={<AdminManageMcqContests />} />
  <Route path="/design-problems" element={<DesignProblemsPage />} />
  <Route path="/design-problems/:slug" element={<DesignSolvePage />} />
   <Route path="/compile" element={<Compiler/>} />
    </Routes>
    </Suspense>
  </>
  )
}

export default App;