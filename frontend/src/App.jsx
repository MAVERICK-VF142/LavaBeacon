import { Routes, Route, Link, useLocation } from "react-router-dom";
import Landing from "./pages/Landing.jsx";
import Demo from "./pages/Demo.jsx";
import Verify from "./pages/Verify.jsx";
import Beacon from "./pages/Beacon.jsx";
import Encrypt from "./pages/Encrypt.jsx";

function NavBar() {
  const location = useLocation();
  const isActive = (path) => location.pathname === path;
  return (
    <nav className="navbar">
      <Link to="/" className="nav-brand">
        LavaBeacon
      </Link>
      <div className="nav-links">
        <Link to="/" className={isActive("/") ? "active" : ""}>
          Product
        </Link>
        <Link to="/beacon" className={isActive("/beacon") ? "active" : ""}>
          Beacon
        </Link>
        <Link to="/encrypt" className={isActive("/encrypt") ? "active" : ""}>
          Encrypt
        </Link>
        <Link to="/demo" className={isActive("/demo") ? "active" : ""}>
          Live demo
        </Link>
        <Link to="/verify" className={isActive("/verify") ? "active" : ""}>
          Verify
        </Link>
      </div>
    </nav>
  );
}

export default function App() {
  return (
    <>
      <NavBar />
      <Routes>
        <Route path="/" element={<Landing />} />
        <Route path="/beacon" element={<Beacon />} />
        <Route path="/encrypt" element={<Encrypt />} />
        <Route path="/demo" element={<Demo />} />
        <Route path="/verify" element={<Verify />} />
        <Route path="/verify/:id" element={<Verify />} />
      </Routes>
    </>
  );
}
