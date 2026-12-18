import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';

const NotFound = () => {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-4 px-6 text-center">
      <p className="text-5xl font-bold text-muted-foreground">404</p>
      <p className="text-sm text-muted-foreground">页面不存在</p>
      <Button asChild>
        <Link to="/">返回交易看板</Link>
      </Button>
    </div>
  );
};

export default NotFound;
