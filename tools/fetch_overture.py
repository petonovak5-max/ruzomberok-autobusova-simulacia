import pyarrow.fs as pf, pyarrow.parquet as pq, pyarrow as pa, os, sys, json, urllib.parse, concurrent.futures as cf
px=urllib.parse.urlparse(os.environ['HTTPS_PROXY'])
fs=pf.S3FileSystem(anonymous=True,region='us-west-2',proxy_options={'scheme':'http','host':px.hostname,'port':px.port}, tls_ca_file_path='/root/.ccr/ca-bundle.crt')
rel='overturemaps-us-west-2/release/2026-12-16.0'
X0,X1,Y0,Y1=19.235,19.36,49.020,49.115
def rg_hits(path):
    pfile=pq.ParquetFile(path,filesystem=fs)
    md=pfile.metadata
    names=[md.schema.column(i).path for i in range(md.num_columns)]
    ix={n:i for i,n in enumerate(names)}
    hits=[]
    for r in range(md.num_row_groups):
        rg=md.row_group(r)
        def st(c): 
            s=rg.column(ix[c]).statistics; return (s.min,s.max)
        xmin=st('bbox.xmin'); xmax=st('bbox.xmax'); ymin=st('bbox.ymin'); ymax=st('bbox.ymax')
        if xmin[0]<=X1 and xmax[1]>=X0 and ymin[0]<=Y1 and ymax[1]>=Y0: hits.append(r)
    return path,hits
def run(theme,typ,out):
    files=[f.path for f in fs.get_file_info(pf.FileSelector(f'{rel}/theme={theme}/type={typ}',recursive=True)) if f.path.endswith('.parquet') or 'part-' in f.path]
    print(theme,typ,len(files),'files',flush=True)
    with cf.ThreadPoolExecutor(16) as ex: res=list(ex.map(rg_hits,files))
    tabs=[]
    for path,hits in res:
        if not hits: continue
        t=pq.ParquetFile(path,filesystem=fs).read_row_groups(hits)
        b=t.column('bbox').combine_chunks()
        import pyarrow.compute as pc
        m=pc.and_(pc.and_(pc.less_equal(b.field('xmin'),X1),pc.greater_equal(b.field('xmax'),X0)),pc.and_(pc.less_equal(b.field('ymin'),Y1),pc.greater_equal(b.field('ymax'),Y0)))
        t=t.filter(m)
        print(' ',path.split('/')[-1],hits,t.num_rows,flush=True)
        if t.num_rows: tabs.append(t)
    if tabs:
        T=pa.concat_tables(tabs,promote_options='permissive')
        pq.write_table(T,out); print('->',out,T.num_rows)
for theme,typ in [(a.split('/')[0],a.split('/')[1]) for a in sys.argv[1:]]:
    run(theme,typ,f'geo/{typ}.parquet')
